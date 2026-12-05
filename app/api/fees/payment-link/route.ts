import { NextResponse } from 'next/server'
import { getUserContext } from '@/lib/supabase/user-context'
import { getOrganizationBillingState } from '@/lib/billing-gate'
import { getAdminClient } from '@/lib/supabase/admin'
import { hasPermission } from '@/lib/permissions'
import { createOrgFeePaymentLink, getOrgRazorpay } from '@/lib/org-razorpay'

export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => null)) as { studentFeeId?: string } | null
    if (!body?.studentFeeId) return NextResponse.json({ error: 'studentFeeId is required.' }, { status: 400 })

    const context = await getUserContext()
    if (!context) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
    if (context.role === 'student' || context.role === 'parent' || !hasPermission(context, 'fees')) return NextResponse.json({ error: 'You do not have access to fees.' }, { status: 403 })

    const billing = await getOrganizationBillingState(context.organization.id, context.organization.plan)
    if (billing.kind === 'suspended') return NextResponse.json({ error: 'Your organisation is suspended because of an unpaid bill. The owner can pay from the billing page to reactivate it.' }, { status: 402 })

    const admin = getAdminClient()
    const org = await getOrgRazorpay(admin, context.organization.id)
    if (!org) return NextResponse.json({ error: 'Connect your Razorpay account in Settings → Payments first.' }, { status: 503 })

    const { data: fee } = await admin
      .from('student_fees')
      .select('id, amount, status, organization_id, student_id, students(full_name, guardian_name, guardian_phone)')
      .eq('id', body.studentFeeId)
      .eq('organization_id', context.organization.id)
      .maybeSingle()
    if (!fee) return NextResponse.json({ error: 'Fee record not found.' }, { status: 404 })
    if (fee.status === 'paid') return NextResponse.json({ error: 'This fee is already paid.' }, { status: 400 })

    const student = Array.isArray(fee.students) ? fee.students[0] : fee.students
    const link = await createOrgFeePaymentLink(org.client, {
      amount: Number(fee.amount),
      studentFeeId: fee.id,
      organizationId: fee.organization_id,
      description: `Fee payment for ${student?.full_name ?? 'student'}`,
      customerName: student?.guardian_name ?? student?.full_name ?? undefined,
      customerPhone: student?.guardian_phone ?? undefined,
    })

    await admin.from('student_fees').update({ razorpay_payment_link_id: link.id, razorpay_payment_link_url: link.short_url }).eq('id', fee.id)

    return NextResponse.json({ url: link.short_url, id: link.id })
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Unable to create payment link.' }, { status: 502 })
  }
}
