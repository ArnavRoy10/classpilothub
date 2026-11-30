import Link from 'next/link'
import { BookOpen, ListChecks, Receipt, UserX } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Card } from '@/components/ui/card'
import { createClient } from '@/lib/supabase/server'
import { hasPermission } from '@/lib/permissions'
import type { UserContext } from '@/lib/supabase/user-context'

function Tile({ href, icon: Icon, label, value, hint }: { href: string; icon: LucideIcon; label: string; value: string; hint: string }) {
  return (
    <Link href={href} className="block rounded-xl transition-transform hover:-translate-y-0.5">
      <Card>
        <div className="flex items-start justify-between gap-3 px-(--card-spacing)">
          <p className="text-sm font-medium text-muted-foreground">{label}</p>
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary/15 text-primary"><Icon className="size-4" aria-hidden /></span>
        </div>
        <div className="px-(--card-spacing)">
          <p className="truncate font-display text-3xl font-semibold tracking-tight">{value}</p>
          <p className="mt-1 truncate text-xs text-muted-foreground">{hint}</p>
        </div>
      </Card>
    </Link>
  )
}

// Shortcuts to the follow-up and learning tools on the owner/admin and teacher dashboards.
// Each tile only appears when the person is allowed to use that section.
export async function NewFeaturesPanel({ context }: { context: UserContext }) {
  const can = (key: string) => hasPermission(context, key)
  if (!can('absences') && !can('quizzes') && !can('materials') && !can('expenses')) return null

  const supabase = await createClient()
  // "Today" in Indian time, whatever time zone the server runs in.
  const todayStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())
  const monthStart = `${todayStr.slice(0, 7)}-01`
  const weekAgo = new Date(Date.now() - 7 * 86_400_000).toISOString()

  let absentToday = 0
  let openQuizzes = 0
  let quizAttempts = 0
  let newMaterials = 0
  let monthExpenses = 0

  await Promise.all([
    (async () => {
      if (!can('absences')) return
      const { data } = await supabase.from('attendance').select('student_id').eq('date', todayStr).eq('status', 'absent')
      absentToday = new Set(((data ?? []) as { student_id: string }[]).map((row) => row.student_id)).size
    })(),
    (async () => {
      if (!can('quizzes')) return
      const { count } = await supabase.from('quizzes').select('id', { count: 'exact', head: true }).eq('status', 'published')
      openQuizzes = count ?? 0
      const attempts = await supabase.from('quiz_attempts').select('id', { count: 'exact', head: true })
      quizAttempts = attempts.count ?? 0
    })(),
    (async () => {
      if (!can('materials')) return
      const { count } = await supabase.from('study_materials').select('id', { count: 'exact', head: true }).gte('created_at', weekAgo)
      newMaterials = count ?? 0
    })(),
    (async () => {
      if (!can('expenses')) return
      const { data } = await supabase.from('expenses').select('amount').gte('spent_on', monthStart)
      monthExpenses = ((data ?? []) as { amount: number | string }[]).reduce((sum, row) => sum + Number(row.amount), 0)
    })(),
  ])

  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {can('absences') && <Tile href="/absences" icon={UserX} label="Absent today" value={String(absentToday)} hint={absentToday === 0 ? 'No absences marked' : 'Tap to alert their families'} />}
      {can('quizzes') && <Tile href="/quizzes" icon={ListChecks} label="Open quizzes" value={String(openQuizzes)} hint={`${quizAttempts} attempt${quizAttempts === 1 ? '' : 's'} so far`} />}
      {can('materials') && <Tile href="/materials" icon={BookOpen} label="Study materials" value={String(newMaterials)} hint="shared this week" />}
      {can('expenses') && <Tile href="/expenses" icon={Receipt} label="Spent this month" value={`₹${monthExpenses.toLocaleString('en-IN')}`} hint="Tap to add or review" />}
    </div>
  )
}
