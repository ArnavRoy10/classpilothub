import { NextResponse } from 'next/server'
import { getUserContext } from '@/lib/supabase/user-context'
import { getAdminClient } from '@/lib/supabase/admin'
import { hasPermission } from '@/lib/permissions'
import { getOrganizationBillingState } from '@/lib/billing-gate'
import { sendAbsenceAlerts } from '@/lib/absence-alerts'

// POST { date: "YYYY-MM-DD", studentIds?: string[], force?: boolean }
// Emails the student and linked parents for everyone marked absent on that date.
export async function POST(request: Request) {
  const context = await getUserContext()
  if (!context) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 })
  if (!hasPermission(context, 'absences')) return NextResponse.json({ error: 'You do not have access to absence alerts.' }, { status: 403 })

  // Organisations suspended for an unpaid bill cannot send alerts.
  const billing = await getOrganizationBillingState(context.organization.id, context.organization.plan)
  if (billing.kind === 'suspended') {
    return NextResponse.json({ error: 'Your organisation is suspended because of an unpaid bill. The owner can pay from the billing page to reactivate it.' }, { status: 402 })
  }

  const body = (await request.json().catch(() => null)) as { date?: string; studentIds?: unknown; force?: boolean } | null
  const date = String(body?.date ?? '')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return NextResponse.json({ error: 'Choose a valid date.' }, { status: 400 })
  const rawIds = body?.studentIds
  const studentIds = Array.isArray(rawIds)
    ? (rawIds as unknown[]).filter((id): id is string => typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id)).slice(0, 500)
    : undefined

  const result = await sendAbsenceAlerts({
    admin: getAdminClient(),
    organizationId: context.organization.id,
    orgName: context.organization.name,
    date,
    studentIds,
    force: body?.force === true,
  })
  if (result.error && result.emails === 0) return NextResponse.json({ error: result.error }, { status: 502 })
  return NextResponse.json(result)
}
