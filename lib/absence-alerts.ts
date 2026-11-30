import 'server-only'

import { Resend } from 'resend'
import { getAdminClient } from '@/lib/supabase/admin'
import { SITE_NAME } from '@/lib/site-url'

type Admin = ReturnType<typeof getAdminClient>
type OutgoingEmail = { from: string; to: string; subject: string; text: string }
type Recipient = { id: string; name: string; email: string; isStudent: boolean }

export type AbsenceAlertResult = {
  absent: number
  alerted: number
  emails: number
  skippedNoEmail: number
  skippedAlready: number
  error?: string
}

// Supabase limits how long a query can be, so long id lists are fetched 100 at a time.
async function selectIn<T>(admin: Admin, table: string, columns: string, column: string, ids: string[]): Promise<T[]> {
  const rows: T[] = []
  for (let i = 0; i < ids.length; i += 100) {
    const { data } = await admin.from(table).select(columns).in(column, ids.slice(i, i + 100))
    if (data) rows.push(...(data as unknown as T[]))
  }
  return rows
}

function dateLabel(date: string) {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
}

// Emails the student and their linked parents when the student was marked absent on `date`.
// Each student is alerted at most once per date unless `force` is set.
export async function sendAbsenceAlerts(options: {
  admin: Admin
  organizationId: string
  orgName: string
  date: string
  studentIds?: string[]
  force?: boolean
  dryRun?: boolean
}): Promise<AbsenceAlertResult> {
  const { admin, organizationId, orgName, date, studentIds, force, dryRun } = options
  const result: AbsenceAlertResult = { absent: 0, alerted: 0, emails: 0, skippedNoEmail: 0, skippedAlready: 0 }

  // 1. Who was absent that day (and in which batch).
  const { data: absentRows, error: absentError } = await admin
    .from('attendance')
    .select('student_id, batch_id')
    .eq('organization_id', organizationId)
    .eq('date', date)
    .eq('status', 'absent')
  if (absentError) return { ...result, error: absentError.message }

  const wanted = studentIds?.length ? new Set(studentIds) : null
  const batchOf = new Map<string, string | null>()
  for (const row of (absentRows ?? []) as { student_id: string; batch_id: string | null }[]) {
    if (wanted && !wanted.has(row.student_id)) continue
    if (!batchOf.has(row.student_id)) batchOf.set(row.student_id, row.batch_id)
  }
  let ids = [...batchOf.keys()]
  result.absent = ids.length
  if (!ids.length) return result

  // 2. Skip students who were already alerted for this date.
  if (!force) {
    const { data: sameDay } = await admin.from('absence_alerts').select('student_id').eq('organization_id', organizationId).eq('absent_date', date)
    const doneIds = new Set(((sameDay ?? []) as { student_id: string }[]).map((row) => row.student_id))
    const before = ids.length
    ids = ids.filter((id) => !doneIds.has(id))
    result.skippedAlready = before - ids.length
    if (!ids.length) return result
  }

  // 3. Names, batches and who to write to.
  const students = await selectIn<{ id: string; full_name: string }>(admin, 'students', 'id, full_name', 'id', ids)
  const studentName = new Map(students.map((student) => [student.id, student.full_name]))
  const batchIds = [...new Set(ids.map((id) => batchOf.get(id)).filter((id): id is string => Boolean(id)))]
  const batches = batchIds.length ? await selectIn<{ id: string; name: string }>(admin, 'batches', 'id, name', 'id', batchIds) : []
  const batchName = new Map(batches.map((batch) => [batch.id, batch.name]))

  const own = await selectIn<{ id: string; full_name: string | null; email: string | null; student_id: string | null; role: string }>(admin, 'profiles', 'id, full_name, email, student_id, role', 'student_id', ids)
  const links = await selectIn<{ parent_profile_id: string; student_id: string }>(admin, 'parent_student_links', 'parent_profile_id, student_id', 'student_id', ids)
  const parentIds = [...new Set(links.map((link) => link.parent_profile_id))]
  const parents = parentIds.length ? await selectIn<{ id: string; full_name: string | null; email: string | null }>(admin, 'profiles', 'id, full_name, email', 'id', parentIds) : []
  const parentById = new Map(parents.map((parent) => [parent.id, parent]))

  const recipients = new Map<string, Recipient[]>()
  const addRecipient = (studentId: string, recipient: Recipient) => {
    const list = recipients.get(studentId) ?? []
    if (!list.some((item) => item.email.toLowerCase() === recipient.email.toLowerCase())) list.push(recipient)
    recipients.set(studentId, list)
  }
  for (const profile of own) {
    if (!profile.student_id || !profile.email) continue
    // A parent account can also carry the student_id; only a student login is addressed as "you".
    addRecipient(profile.student_id, { id: profile.id, name: profile.full_name || 'there', email: profile.email, isStudent: profile.role === 'student' })
  }
  for (const link of links) {
    const parent = parentById.get(link.parent_profile_id)
    if (parent?.email) addRecipient(link.student_id, { id: parent.id, name: parent.full_name || 'there', email: parent.email, isStudent: false })
  }

  // 4. Build the emails.
  const from = `${SITE_NAME} <${process.env.RESEND_EMAIL_DOMAIN ? `no-reply@${process.env.RESEND_EMAIL_DOMAIN}` : 'onboarding@resend.dev'}>`
  const label = dateLabel(date)
  const emails: OutgoingEmail[] = []
  const alertedIds: string[] = []
  for (const studentId of ids) {
    const list = recipients.get(studentId) ?? []
    if (!list.length) { result.skippedNoEmail++; continue }
    const name = studentName.get(studentId) ?? 'Your child'
    const batch = batchOf.get(studentId) ? batchName.get(batchOf.get(studentId) as string) : undefined
    const batchText = batch ? ` in ${batch}` : ''
    alertedIds.push(studentId)
    for (const recipient of list) {
      emails.push({
        from,
        to: recipient.email,
        subject: recipient.isStudent ? `You were marked absent on ${label}` : `Absence alert: ${name} on ${label}`,
        text: recipient.isStudent
          ? `Hi ${recipient.name},\n\nYou were marked absent${batchText} on ${label}.\n\nIf this is a mistake, please tell your teacher or contact ${orgName}.\n\n${orgName}`
          : `Hi ${recipient.name},\n\n${name} was marked absent${batchText} on ${label}.\n\nIf this is unexpected, please contact ${orgName}. If you have already informed the center, you can ignore this message.\n\n${orgName}`,
      })
    }
  }
  result.alerted = alertedIds.length
  result.emails = emails.length
  if (dryRun || !emails.length) return result

  // 5. Send, then remember who was alerted.
  const apiKey = process.env.RESEND_API_KEY
  if (!apiKey) return { ...result, alerted: 0, emails: 0, error: 'Email delivery is not configured (RESEND_API_KEY).' }
  const resend = new Resend(apiKey)
  let sentEmails = 0
  for (let i = 0; i < emails.length; i += 100) {
    const chunk = emails.slice(i, i + 100)
    const { error } = await resend.batch.send(chunk)
    if (error) { console.error('Absence alert batch failed:', error.message); result.error = error.message; continue }
    sentEmails += chunk.length
  }
  result.emails = sentEmails
  if (sentEmails > 0) {
    const { error } = await admin.from('absence_alerts').upsert(
      alertedIds.map((studentId) => ({ organization_id: organizationId, student_id: studentId, absent_date: date, recipients: (recipients.get(studentId) ?? []).length, sent_at: new Date().toISOString() })),
      { onConflict: 'student_id,absent_date' },
    )
    if (error) console.error('Could not save the absence alert log (did you run docs/new-features.sql?):', error.message)

    // Also show it in the notification bell of the student and their parents.
    const notifications = alertedIds.flatMap((studentId) =>
      (recipients.get(studentId) ?? []).map((recipient) => ({
        p_user: recipient.id,
        p_org: organizationId,
        p_type: 'absence',
        p_title: recipient.isStudent ? 'You were marked absent' : `${studentName.get(studentId) ?? 'Your child'} was marked absent`,
        p_message: `Absent on ${label}. Contact ${orgName} if this is unexpected.`,
        p_related: studentId,
      })),
    )
    for (let i = 0; i < notifications.length; i += 20) {
      await Promise.all(notifications.slice(i, i + 20).map((args) => admin.rpc('cph_push_notification', args)))
    }
  }
  return result
}
