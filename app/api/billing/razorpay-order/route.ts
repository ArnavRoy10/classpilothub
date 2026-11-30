import { NextResponse } from 'next/server'
import { getBillingContext } from '@/lib/billing'
import { razorpay } from '@/lib/razorpay'
import { computeBillingState } from '@/lib/billing-state'
import { PLANS, normalizePlan } from '@/lib/plans'

// Creates a one-time Razorpay order for one month of a plan. Razorpay's checkout then lists the UPI apps on the
// owner's phone. The money arrives through the `payment.captured` webhook (see app/api/razorpay/webhook/route.ts),
// which activates the plan for 30 days. Same rules as the QR payment: one month, no autopay.
export async function POST(request: Request) {
  try {
    if (!razorpay || !process.env.RAZORPAY_KEY_ID) return NextResponse.json({ error: 'Razorpay is not configured.' }, { status: 503 })

    const body = (await request.json().catch(() => null)) as { plan?: string } | null
    const planId = normalizePlan(body?.plan)
    if (!planId) return NextResponse.json({ error: 'Invalid plan.' }, { status: 400 })

    const context = await getBillingContext()
    if (!context) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
    if (context.profile.role !== 'owner') return NextResponse.json({ error: 'Only organization owners can manage billing.' }, { status: 403 })

    const state = computeBillingState(context.subscription, context.organization.plan)
    const plan = PLANS[planId]

    if (state.kind === 'trial' || state.kind === 'unknown') {
      return NextResponse.json({ error: 'You are on a free trial. Payment starts when the trial ends.' }, { status: 400 })
    }
    if (state.mustPay && planId !== state.planId) {
      return NextResponse.json({ error: `Clear your pending ${state.planName} bill (₹${state.amountDue}) before changing plans.` }, { status: 403 })
    }
    // A one-month payment must not be added on top of a running autopay, or the plan would be charged twice.
    const sid = (context.subscription?.stripe_subscription_id as string | null | undefined) ?? ''
    if (state.kind === 'active' && !state.cancelAtPeriodEnd && sid && !sid.startsWith('qr:')) {
      return NextResponse.json({ error: 'Auto-renew is already on for your plan, so there is nothing to pay now.' }, { status: 400 })
    }

    const students = context.usage?.student_count ?? 0
    const teachers = context.usage?.teacher_count ?? 0
    if (students > plan.maxStudents || teachers > plan.maxTeachers) {
      return NextResponse.json({ error: `${plan.name} allows ${plan.limits}. You currently have ${students} students and ${teachers} teachers.` }, { status: 400 })
    }

    // The plan and organisation live in the order's notes, which the webhook trusts. The browser cannot change them.
    const order = await razorpay.orders.create({
      amount: plan.monthly * 100,
      currency: 'INR',
      receipt: `plan_${String(context.organization.id).slice(0, 20)}_${Date.now() % 1_000_000_000}`,
      notes: { kind: 'plan_order', organization_id: String(context.organization.id), plan: planId },
    })

    return NextResponse.json({
      keyId: process.env.RAZORPAY_KEY_ID,
      orderId: order.id,
      amount: order.amount,
      currency: order.currency,
      description: `${plan.name} plan · 1 month`,
    })
  } catch (error) {
    // Razorpay SDK errors are plain objects: { statusCode, error: { code, description } }
    const rzp = (error as { statusCode?: number; error?: { code?: string; description?: string } } | null) ?? {}
    console.error('Razorpay plan order failed:', rzp.statusCode, rzp.error?.code, rzp.error?.description ?? error)
    return NextResponse.json({ error: 'Unable to start the payment.', detail: rzp.error?.description ?? null }, { status: 502 })
  }
}
