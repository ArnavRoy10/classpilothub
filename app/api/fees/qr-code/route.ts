import { NextResponse } from 'next/server'
import { getUserContext } from '@/lib/supabase/user-context'
import { getOrganizationBillingState } from '@/lib/billing-gate'
import { getAdminClient } from '@/lib/supabase/admin'
import { hasPermission } from '@/lib/permissions'
import { createOrgFeeQrCode, getOrgRazorpay } from '@/lib/org-razorpay'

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
      .select('id, amount, status, organization_id, student_id, students(full_name)')
      .eq('id', body.studentFeeId)
      .eq('organization_id', context.organization.id)
      .maybeSingle()
    if (!fee) return NextResponse.json({ error: 'Fee record not found.' }, { status: 404 })
    if (fee.status === 'paid') return NextResponse.json({ error: 'This fee is already paid.' }, { status: 400 })

    const student = Array.isArray(fee.students) ? fee.students[0] : fee.students
    const qr = await createOrgFeeQrCode(org.client, {
      amount: Number(fee.amount),
      studentFeeId: fee.id,
      organizationId: fee.organization_id,
      description: `Fee - ${student?.full_name ?? 'student'}`,
    })

    await admin.from('student_fees').update({ razorpay_qr_code_id: qr.id, razorpay_qr_code_image: qr.image_url }).eq('id', fee.id)

    return NextResponse.json({ imageUrl: qr.image_url, id: qr.id })
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Unable to create QR code.' }, { status: 502 })
  }
}
