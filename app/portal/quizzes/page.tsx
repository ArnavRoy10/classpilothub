import Link from 'next/link'
import { createClient } from '@/lib/supabase/server'
import { PortalHeader, EmptyState, StatusPill } from '@/components/portal/portal-shell'

type Quiz = { id: string; title: string; description: string | null; duration_minutes: number; created_at: string; question_count: number | null }
type Attempt = { quiz_id: string; score: number | string; total: number | string }

export default async function PortalQuizzesPage() {
  const supabase = await createClient()
  const fields = 'id, title, description, duration_minutes, created_at'

  // Each quiz is one card; the number of questions inside it is shown on the card.
  let quizzes: Quiz[] = []
  const withCount = await supabase.from('quizzes').select(`${fields}, quiz_questions(count)`).eq('status', 'published').order('created_at', { ascending: false })
  if (!withCount.error) {
    const rows = (withCount.data ?? []) as unknown as (Omit<Quiz, 'question_count'> & { quiz_questions?: { count: number }[] })[]
    quizzes = rows.map(({ quiz_questions, ...quiz }) => ({ ...quiz, question_count: quiz_questions?.[0]?.count ?? 0 }))
  } else {
    const plain = await supabase.from('quizzes').select(fields).eq('status', 'published').order('created_at', { ascending: false })
    quizzes = ((plain.data ?? []) as unknown as Omit<Quiz, 'question_count'>[]).map((quiz) => ({ ...quiz, question_count: null }))
  }

  const ids = quizzes.map((quiz) => quiz.id)
  const { data: attemptData } = ids.length ? await supabase.from('quiz_attempts').select('quiz_id, score, total').in('quiz_id', ids) : { data: [] as Attempt[] }
  const attempts = new Map(((attemptData ?? []) as Attempt[]).map((attempt) => [attempt.quiz_id, attempt]))

  return (
    <>
      <PortalHeader title="Quizzes" description="Online tests from your teachers. You can take each quiz once." />
      {quizzes.length ? (
        <div className="grid gap-4 md:grid-cols-2">
          {quizzes.map((quiz) => {
            const attempt = attempts.get(quiz.id)
            return (
              <article key={quiz.id} className="rounded-xl border border-border bg-card p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <h2 className="font-display text-lg font-semibold">{quiz.title}</h2>
                  <StatusPill>{attempt ? `${Number(attempt.score)} / ${Number(attempt.total)}` : `${quiz.duration_minutes} min`}</StatusPill>
                </div>
                {quiz.question_count !== null && <p className="mt-2 text-xs text-muted-foreground">{quiz.question_count} question{quiz.question_count === 1 ? '' : 's'}</p>}
                {quiz.description && <p className="mt-3 text-sm leading-6 text-muted-foreground">{quiz.description}</p>}
                <Link href={`/portal/quizzes/${quiz.id}`} className="mt-4 inline-flex h-9 items-center rounded-full bg-primary px-4 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90">
                  {attempt ? 'See result' : 'Start quiz'}
                </Link>
              </article>
            )
          })}
        </div>
      ) : (
        <EmptyState text="No quizzes are open right now." />
      )}
    </>
  )
}
