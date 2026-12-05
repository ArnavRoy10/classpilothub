import 'server-only'

import { getAdminClient } from '@/lib/supabase/admin'
import { getOrganizationBillingState } from '@/lib/billing-gate'

type Admin = ReturnType<typeof getAdminClient>

export type BatchFeeResult = {
  month: string
  students: number
  created: number
  skippedExisting: number
  skippedNoFee: number
  notified: number
  error?: string
}

const PLAN_NAME = 'Monthly batch fee'
const DUE_DAY = 10 // invoices are due on the 10th of the month
const GRACE_DAYS = 7 // when the 10th has already passed (new student, late run), due this many days from today

// "Today" in India (IST = UTC+5:30), as YYYY-MM-DD, because servers run in UTC.
function todayInIndia() {
  return new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10)
}
function addDays(date: string, days: number) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
}
function monthLabel(month: string) {
  return new Date(`${month}T00:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' })
}
function dayLabel(date: string) {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' })
}
const rupees = (value: number) => `₹${value.toLocaleString('en-IN')}`

// Supabase limits how long a query can be, so long id lists are fetched 100 at a time.
async function selectIn<T>(admin: Admin, table: string, columns: string, column: string, ids: string[]): Promise<T[]> {
  const rows: T[] = []
  for (let i = 0; i < ids.length; i += 100) {
    const { data } = await admin.from(table).select(columns).in(column, ids.slice(i, i + 100))
    if (data) rows.push(...(data as unknown as T[]))
  }
  return rows
}

// Finds (or creates) the plan that automatic invoices are filed under.
async function ensurePlan(admin: Admin, organizationId: string, defaultAmount: number): Promise<{ id: string | null; error?: string }> {
  const { data: existing } = await admin.from('fee_plans').select('id').eq('organization_id', organizationId).eq('name', PLAN_NAME).limit(1).maybeSingle()
  if (existing?.id) return { id: existing.id as string }

  const base = { organization_id: organizationId, name: PLAN_NAME, amount: defaultAmount, frequency: 'monthly' }
  const description = 'Created automatically from each batch\'s monthly fee.'
  // First the same fields the Fees screen uses, then with a status, then the bare minimum.
  const attempts = [{ ...base, description }, { ...base, description, status: 'active' }, base]
  let lastError = 'unknown error'
  for (const row of attempts) {
    const { data, error } = await admin.from('fee_plans').insert(row).select('id').single()
    if (!error && data?.id) return { id: data.id as string }
    if (error) {
      lastError = error.message
      console.error('Could not create the monthly batch fee plan:', error.message)
    }
  }
  return { id: null, error: lastError }
}

// Creates this month's invoice for every student whose batch has a monthly fee, then
// tells the student (and linked parents) in their notification bell.
//   amount = the student's special fee if they have one, otherwise the fees of their batches added together.
//   Safe to run many times: a student never gets two invoices for the same month.
export async function generateBatchFees(options: { admin: Admin; organizationId: string; dryRun?: boolean }): Promise<BatchFeeResult> {
  const { admin, organizationId, dryRun } = options
  const today = todayInIndia()
  const month = `${today.slice(0, 7)}-01`
  const result: BatchFeeResult = { month, students: 0, created: 0, skippedExisting: 0, skippedNoFee: 0, notified: 0 }

  // 1. Batches that charge a monthly fee.
  const { data: batchRows, error: batchError } = await admin.from('batches').select('id, name, monthly_fee').eq('organization_id', organizationId)
  if (batchError) return { ...result, error: batchError.message }
  const batches = ((batchRows ?? []) as { id: string; name: string; monthly_fee: number | string | null }[])
    .map((batch) => ({ id: batch.id, name: batch.name, fee: Number(batch.monthly_fee) }))
    .filter((batch) => Number.isFinite(batch.fee) && batch.fee > 0)
  if (!batches.length) return result
  const batchById = new Map(batches.map((batch) => [batch.id, batch]))

  // 2. Who is in those batches.
  const links = await selectIn<{ batch_id: string; student_id: string }>(admin, 'batch_students', 'batch_id, student_id', 'batch_id', batches.map((batch) => batch.id))
  const batchesOfStudent = new Map<string, string[]>()
  for (const link of links) batchesOfStudent.set(link.student_id, [...(batchesOfStudent.get(link.student_id) ?? []), link.batch_id])
  const studentIds = [...batchesOfStudent.keys()]
  if (!studentIds.length) return result

  const students = await selectIn<{ id: string; full_name: string; special_monthly_fee?: number | string | null }>(admin, 'students', '*', 'id', studentIds)

  // 3. Work out what each student owes this month.
  const dueDate = (() => {
    const tenth = `${today.slice(0, 7)}-${String(DUE_DAY).padStart(2, '0')}`
    return tenth >= today ? tenth : addDays(today, GRACE_DAYS)
  })()
  const wanted: { studentId: string; name: string; amount: number; batchNames: string }[] = []
  for (const student of students) {
    const batchList = (batchesOfStudent.get(student.id) ?? []).map((id) => batchById.get(id)).filter((batch): batch is NonNullable<typeof batch> => Boolean(batch))
    const special = student.special_monthly_fee === null || student.special_monthly_fee === undefined || student.special_monthly_fee === '' ? null : Number(student.special_monthly_fee)
    const amount = special !== null && Number.isFinite(special) ? special : batchList.reduce((sum, batch) => sum + batch.fee, 0)
    if (!(amount > 0)) { result.skippedNoFee++; continue }
    wanted.push({ studentId: student.id, name: student.full_name, amount, batchNames: batchList.map((batch) => batch.name).join(', ') })
  }
  result.students = wanted.length
  if (!wanted.length) return result

  // 4. Skip students who already have this month's invoice.
  const existing = new Set<string>()
  for (let i = 0; i < wanted.length; i += 100) {
    const { data, error } = await admin.from('student_fees').select('student_id').eq('organization_id', organizationId).eq('billing_month', month).in('student_id', wanted.slice(i, i + 100).map((item) => item.studentId))
    if (error) {
      return { ...result, error: /billing_month/i.test(error.message) ? 'Run docs/batch-fees.sql in Supabase first.' : error.message }
    }
    for (const row of data ?? []) existing.add(row.student_id as string)
  }
  const todo = wanted.filter((item) => !existing.has(item.studentId))
  result.skippedExisting = wanted.length - todo.length
  if (dryRun || !todo.length) { result.created = dryRun ? todo.length : 0; return result }

  // 5. Create the invoices. The unique index makes a repeat run (or two at once) a no-op.
  const plan = await ensurePlan(admin, organizationId, Math.max(...batches.map((batch) => batch.fee)))
  if (!plan.id) return { ...result, error: `Could not create the "Monthly batch fee" plan: ${plan.error}` }
  const planId = plan.id
  const created: { id: string; student_id: string; amount: number | string }[] = []
  for (let i = 0; i < todo.length; i += 100) {
    const { data, error } = await admin
      .from('student_fees')
      .upsert(
        todo.slice(i, i + 100).map((item) => ({ organization_id: organizationId, student_id: item.studentId, fee_plan_id: planId, amount: item.amount, due_date: dueDate, billing_month: month })),
        { onConflict: 'student_id,billing_month', ignoreDuplicates: true },
      )
      .select('id, student_id, amount')
    if (error) { result.error = /billing_month|on conflict/i.test(error.message) ? 'Run docs/batch-fees.sql in Supabase first.' : error.message; break }
    created.push(...((data ?? []) as typeof created))
  }
  result.created = created.length
  if (!created.length) return result

  // 6. Notification bell: the student, and the parents linked to that student. Only for invoices created just now.
  const createdIds = created.map((fee) => fee.student_id)
  const [studentLogins, parentLinks] = await Promise.all([
    selectIn<{ id: string; student_id: string }>(admin, 'profiles', 'id, student_id', 'student_id', createdIds),
    selectIn<{ parent_profile_id: string; student_id: string }>(admin, 'parent_student_links', 'parent_profile_id, student_id', 'student_id', createdIds),
  ])
  const recipients = new Map<string, { id: string; isStudent: boolean }[]>()
  const add = (studentId: string, id: string, isStudent: boolean) => {
    const list = recipients.get(studentId) ?? []
    if (!list.some((entry) => entry.id === id)) recipients.set(studentId, [...list, { id, isStudent }])
  }
  for (const login of studentLogins) add(login.student_id, login.id, true)
  for (const link of parentLinks) add(link.student_id, link.parent_profile_id, false)

  const detail = new Map(todo.map((item) => [item.studentId, item]))
  const notifications = created.flatMap((fee) => {
    const item = detail.get(fee.student_id)
    if (!item) return []
    return (recipients.get(fee.student_id) ?? []).map((recipient) => ({
      p_user: recipient.id,
      p_org: organizationId,
      p_type: 'fee',
      p_title: recipient.isStudent ? `Fee due: ${rupees(Number(fee.amount))}` : `${item.name}: fee of ${rupees(Number(fee.amount))} due`,
      p_message: `${monthLabel(month)} fee for ${item.batchNames}. Due ${dayLabel(dueDate)}.`,
      p_related: fee.id,
    }))
  })
  for (let i = 0; i < notifications.length; i += 20) {
    const outcomes = await Promise.all(notifications.slice(i, i + 20).map((args) => admin.rpc('cph_push_notification', args)))
    for (const outcome of outcomes) {
      if (outcome.error) console.error('Fee notification failed:', outcome.error.message)
      else result.notified++
    }
  }
  return result
}

// Used by the daily cron: runs the above for every organisation that is not suspended for non-payment.
export async function generateForAllOrganizations(admin: Admin, dryRun = false) {
  const totals = { organisations: 0, created: 0, notified: 0, errors: 0 }
  const { data: orgs, error } = await admin.from('organizations').select('id, plan').limit(1000)
  if (error) return { ...totals, errors: 1 }
  for (const org of (orgs ?? []) as { id: string; plan: string | null }[]) {
    try {
      const state = await getOrganizationBillingState(org.id, org.plan)
      if (state.kind === 'suspended') continue
      const outcome = await generateBatchFees({ admin, organizationId: org.id, dryRun })
      totals.organisations++
      totals.created += outcome.created
      totals.notified += outcome.notified
      if (outcome.error) { totals.errors++; console.error('Batch fee generation failed for', org.id, outcome.error) }
    } catch (caught) {
      totals.errors++
      console.error('Batch fee generation crashed for', org.id, caught)
    }
  }
  return totals
}
