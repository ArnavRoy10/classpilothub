import { NextResponse } from 'next/server'
import { getAdminClient } from '@/lib/supabase/admin'
import { getOrganizationBillingState } from '@/lib/billing-gate'
import { sendAbsenceAlerts } from '@/lib/absence-alerts'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

// "Today" in India (IST = UTC+5:30), as YYYY-MM-DD, because the cron itself runs in UTC.
function todayInIndia() {
  return new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10)
}

// GET /api/cron/absence-alerts            -> alerts everyone marked absent today (Vercel calls this every evening)
// GET /api/cron/absence-alerts?dryRun=1   -> counts only, sends nothing
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET
  if (!secret) return NextResponse.json({ error: 'CRON_SECRET is not set.' }, { status: 500 })
  if (request.headers.get('authorization') !== `Bearer ${secret}`) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const dryRun = new URL(request.url).searchParams.get('dryRun') === '1'
  const admin = getAdminClient()
  const date = todayInIndia()

  const { data: orgs, error } = await admin.from('organizations').select('id, name, plan').limit(1000)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  const totals = { date, organisations: 0, absent: 0, alerted: 0, emails: 0, skippedNoEmail: 0, skippedAlready: 0, errors: 0 }
  for (const org of (orgs ?? []) as { id: string; name: string | null; plan: string | null }[]) {
    try {
      const state = await getOrganizationBillingState(org.id, org.plan)
      if (state.kind === 'suspended') continue
      const result = await sendAbsenceAlerts({ admin, organizationId: org.id, orgName: org.name || 'Your coaching center', date, dryRun })
      totals.organisations++
      totals.absent += result.absent
      totals.alerted += result.alerted
      totals.emails += result.emails
      totals.skippedNoEmail += result.skippedNoEmail
      totals.skippedAlready += result.skippedAlready
      if (result.error) totals.errors++
    } catch (caught) {
      console.error('Absence alerts failed for', org.id, caught)
      totals.errors++
    }
  }
  return NextResponse.json({ dryRun, ...totals })
}
