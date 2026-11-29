import Link from 'next/link'
import { notFound } from 'next/navigation'
import { getUserContext } from '@/lib/supabase/user-context'
import { createClient } from '@/lib/supabase/server'
import { PortalHeader, EmptyState, StatCard } from '@/components/portal/portal-shell'
import { QuizTaker } from '@/components/portal/quiz-taker'

export default async function PortalQuizPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const context = await getUserContext()
  const supabase = await createClient()

  const { data: quiz } = await supabase.from('quizzes').select('id, title, description, duration_minutes').eq('id', id).maybeSingle()
  if (!quiz) notFound()

  const { data: attempts } = await supabase.from('quiz_attempts').select('score, total').eq('quiz_id', id)
  const attempt = (attempts ?? [])[0] as { score: number | string; total: number | string } | undefined

  const back = <Link href="/portal/quizzes" className="mb-4 inline-block text-sm text-primary hover:underline">← All quizzes</Link>

  if (attempt) {
    const score = Number(attempt.score)
    const total = Number(attempt.total)
    return (
      <>
        {back}
        <PortalHeader title={quiz.title} description="Your result for this quiz." />
        <div className="grid gap-4 sm:grid-cols-2">
          <StatCard label="Score" value={`${score} / ${total}`} />
          <StatCard label="Percentage" value={`${total ? Math.round((score / total) * 100) : 0}%`} />
        </div>
      </>
    )
  }

  if (context?.role !== 'student') {
    return (
      <>
        {back}
        <PortalHeader title={quiz.title} description="This quiz is taken by the student." />
        <EmptyState text="Only the student can take a quiz. Their result will show here once they finish." />
      </>
    )
  }

  const { data: questionData } = await supabase.from('quiz_questions').select('id, question, options, marks').eq('quiz_id', id).order('position')
  const questions = ((questionData ?? []) as { id: string; question: string; options: unknown; marks: number | string }[]).map((row) => ({
    id: row.id,
    question: row.question,
    options: Array.isArray(row.options) ? (row.options as unknown[]).map(String) : [],
    marks: Number(row.marks),
  }))

  if (!questions.length) {
    return (
      <>
        {back}
        <PortalHeader title={quiz.title} description="This quiz has no questions yet." />
        <EmptyState text="Please check back later." />
      </>
    )
  }

  return (
    <>
      {back}
      <PortalHeader title={quiz.title} description={quiz.description || `Answer all questions. You have ${quiz.duration_minutes} minutes and can submit only once.`} />
      <QuizTaker quizId={quiz.id} durationMinutes={quiz.duration_minutes} questions={questions} />
    </>
  )
}
