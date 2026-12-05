import { NextResponse } from 'next/server'
import crypto from 'node:crypto'
import { getAdminClient } from '@/lib/supabase/admin'
import { verifyRazorpaySignature } from '@/lib/razorpay'
import { getOrgRazorpay } from '@/lib/org-razorpay'

type Admin = ReturnType<typeof getAdminClient>

type RazorpayEvent = {
  id?: string
  event?: string
  payload?: {
    payment_link?: { entity?: { notes?: { student_fee_id?: string }; amount_paid?: number } }
    payment?: { entity?: { id?: string; order_id?: string; invoice_id?: string; amount?: number; notes?: { student_fee_id?: string } } }
  }
}

// Records money received for one fee, and marks the fee paid once everything paid so far covers it.
// The fee must belong to THIS center: the webhook is signed with the center's own secret, so this check
// stops one center from touching another center's fees.
async function recordFeePayment(admin: Admin, organizationId: string, studentFeeId: string, amountRupees: number, method: string) {
  if (!(amountRupees > 0)) return
  const { data: fee } = await admin.from('student_fees').select('id, amount').eq('id', studentFeeId).eq('organization_id', organizationId).maybeSingle()
  if (!fee) return
  await admin.from('payments').insert({ student_fee_id: fee.id, amount: amountRupees, method })
  const { data: paidRows } = await admin.from('payments').select('amount').eq('student_fee_id', fee.id)
  const paidTotal = (paidRows ?? []).reduce((sum, row) => sum + Number(row.amount), 0)
  if (paidTotal + 0.001 >= Number(fee.amount)) await admin.from('student_fees').update({ status: 'paid' }).eq('id', fee.id)
}

export async function POST(request: Request, { params }: { params: Promise<{ organizationId: string }> }) {
  const { organizationId } = await params
  if (!/^[0-9a-f-]{36}$/i.test(organizationId)) return NextResponse.json({ error: 'Not found.' }, { status: 404 })

  const payload = await request.text()
  const signature = request.headers.get('x-razorpay-signature')
  const admin = getAdminClient()
  const org = await getOrgRazorpay(admin, organizationId)
  if (!org) return NextResponse.json({ error: 'Payments are not set up for this center.' }, { status: 404 })
  if (!signature || !verifyRazorpaySignature(payload, signature, org.webhookSecret)) return NextResponse.json({ error: 'Invalid signature.' }, { status: 400 })

  let event: RazorpayEvent
  try {
    event = JSON.parse(payload)
  } catch {
    return NextResponse.json({ error: 'Invalid webhook payload.' }, { status: 400 })
  }
  if (!event.event) return NextResponse.json({ error: 'Invalid webhook event.' }, { status: 400 })

  // Razorpay sends the event id in a header. The same event can arrive twice, so each one is only handled once.
  const eventId = request.headers.get('x-razorpay-event-id') ?? event.id ?? crypto.createHash('sha256').update(payload).digest('hex')
  const { error: claimError } = await admin.from('billing_webhook_events').insert({ stripe_event_id: `razorpay:${organizationId}:${eventId}`, event_type: event.event })
  if (claimError) {
    if (claimError.code === '23505') return NextResponse.json({ received: true, duplicate: true })
    return NextResponse.json({ error: 'Unable to record webhook event.' }, { status: 500 })
  }

  // A parent or student finished paying through a payment link.
  if (event.event === 'payment_link.paid') {
    const link = event.payload?.payment_link?.entity
    const feeId = link?.notes?.student_fee_id
    if (feeId) await recordFeePayment(admin, organizationId, String(feeId), (link?.amount_paid ?? 0) / 100, 'razorpay_payment_link')
  }

  // A captured payment: the portal's Pay button (UPI app, UPI ID, net banking, wallet, card) or a fee QR code.
  if (event.event === 'payment.captured') {
    const payment = event.payload?.payment?.entity
    // Payment-link payments are recorded by payment_link.paid above, so they are skipped here.
    if (payment && !payment.invoice_id) {
      let feeId: string | undefined
      let method = 'razorpay_qr_code'
      if (payment.order_id) {
        // What the order is for is read from the order's notes (created by our server), because the notes
        // sent along with a payment can be edited by the payer.
        try {
          const order = await org.client.orders.fetch(payment.order_id)
          const notes = (order?.notes ?? {}) as { student_fee_id?: string }
          if (notes.student_fee_id) { feeId = String(notes.student_fee_id); method = 'razorpay_upi_checkout' }
        } catch (error) {
          console.error('Could not check the Razorpay order:', error instanceof Error ? error.message : error)
        }
      } else if (payment.notes?.student_fee_id) {
        feeId = String(payment.notes.student_fee_id)
      }
      if (feeId) await recordFeePayment(admin, organizationId, feeId, (payment.amount ?? 0) / 100, method)
    }
  }

  return NextResponse.json({ received: true })
}
