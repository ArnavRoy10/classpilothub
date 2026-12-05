import { NextResponse } from 'next/server'
import { getUserContext } from '@/lib/supabase/user-context'
import { createClient } from '@/lib/supabase/server'
import { getAdminClient } from '@/lib/supabase/admin'
import { getOrgRazorpay } from '@/lib/org-razorpay'

// POST { studentFeeId } -> creates a Razorpay order, on the CENTER'S OWN Razorpay account, for what is still unpaid on that fee.
// The amount and the fee are decided here on the server, so the payer cannot change them.
export async function POST(request: Request) {
  try {
    const context = await getUserContext()
    if (!context) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 })
    if (context.role !== 'student' && context.role !== 'parent') return NextResponse.json({ error: 'Only students and parents can pay from the portal.' }, { status: 403 })
    if (context.permissions.fees === false) return NextResponse.json({ error: 'You do not have access to fees.' }, { status: 403 })

    // The money goes to the center's own Razorpay account, using the keys its owner saved in Settings → Payments.
    const admin = getAdminClient()
    const org = await getOrgRazorpay(admin, context.organization.id)
    if (!org) return NextResponse.json({ error: 'Online payment is not set up for this center yet. Please pay at the center.' }, { status: 503 })

    const body = (await request.json().catch(() => null)) as { studentFeeId?: string } | null
    const feeId = String(body?.studentFeeId ?? '')
    if (!/^[0-9a-f-]{36}$/i.test(feeId)) return NextResponse.json({ error: 'Invalid fee.' }, { status: 400 })

    // Which students this login may pay for: the student's own record, or the children linked to a parent.
    const supabase = await createClient()
    const [{ data: profile }, { data: links }] = await Promise.all([
      supabase.from('profiles').select('student_id').eq('id', context.userId).maybeSingle(),
      supabase.from('parent_student_links').select('student_id').eq('parent_profile_id', context.userId),
    ])
    const allowed = new Set<string>([...(links ?? []).map((link) => String(link.student_id)), ...(profile?.student_id ? [String(profile.student_id)] : [])])

    const { data: fee } = await admin.from('student_fees').select('id, amount, status, student_id, organization_id').eq('id', feeId).maybeSingle()
    if (!fee || !allowed.has(String(fee.student_id)) || fee.organization_id !== context.organization.id) {
      return NextResponse.json({ error: 'Fee not found.' }, { status: 404 })
    }
    if (fee.status === 'paid') return NextResponse.json({ error: 'This fee is already paid.' }, { status: 400 })

    const { data: payments } = await admin.from('payments').select('amount').eq('student_fee_id', fee.id)
    const paid = (payments ?? []).reduce((sum, payment) => sum + Number(payment.amount), 0)
    const remaining = Math.round((Number(fee.amount) - paid) * 100) / 100
    if (remaining < 1) return NextResponse.json({ error: 'Nothing is left to pay on this fee.' }, { status: 400 })

    // The fee is stored in the order's notes. The webhook reads it from there, not from anything the browser sends.
    const notes = { student_fee_id: String(fee.id), organization_id: String(fee.organization_id) }
    const order = await org.client.orders.create({
      amount: Math.round(remaining * 100),
      currency: 'INR',
      receipt: `fee_${String(fee.id).slice(0, 30)}`,
      notes,
    })

    return NextResponse.json({
      keyId: org.keyId,
      orderId: order.id,
      amount: order.amount,
      currency: order.currency,
      name: context.organization.name,
      description: 'Fee payment',
      prefill: { name: context.fullName, email: context.email },
    })
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Unable to start the payment.' }, { status: 502 })
  }
}
