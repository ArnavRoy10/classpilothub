'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Loader2, Send } from 'lucide-react'
import { toast } from 'sonner'
import { createClient } from '@/lib/supabase/client'

type Question = { id: string; question: string; options: string[]; marks: number }

const letters = ['A', 'B', 'C', 'D', 'E', 'F']

function formatTime(totalSeconds: number) {
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

// The student's quiz screen. Answers are marked on the server, so the correct answers are never sent to the browser.
export function QuizTaker({ quizId, durationMinutes, questions }: { quizId: string; durationMinutes: number; questions: Question[] }) {
  const router = useRouter()
  const [answers, setAnswers] = useState<Record<string, number>>({})
  const [secondsLeft, setSecondsLeft] = useState(durationMinutes * 60)
  const [submitting, setSubmitting] = useState(false)
  const [result, setResult] = useState<{ score: number; total: number } | null>(null)
  const answersRef = useRef(answers)
  const submittedRef = useRef(false)
  answersRef.current = answers

  // The start time is remembered, so refreshing the page does not give extra time.
  useEffect(() => {
    const key = `quiz-start:${quizId}`
    let started = Date.now()
    try {
      const saved = Number(window.localStorage.getItem(key))
      if (saved > 0) started = saved
      else window.localStorage.setItem(key, String(started))
    } catch { /* storage unavailable: the timer simply restarts on refresh */ }
    const tick = () => setSecondsLeft(Math.max(durationMinutes * 60 - Math.floor((Date.now() - started) / 1000), 0))
    tick()
    const interval = window.setInterval(tick, 1000)
    return () => window.clearInterval(interval)
  }, [quizId, durationMinutes])

  const submit = useCallback(async (auto: boolean) => {
    if (submittedRef.current) return
    submittedRef.current = true
    setSubmitting(true)
    const { data, error } = await createClient().rpc('submit_quiz', { p_quiz_id: quizId, p_answers: answersRef.current })
    if (error) {
      submittedRef.current = false
      setSubmitting(false)
      toast.error(error.message || 'Unable to submit the quiz')
      if (/already submitted/i.test(error.message)) router.refresh()
      return
    }
    try { window.localStorage.removeItem(`quiz-start:${quizId}`) } catch { /* ignore */ }
    const row = (data ?? {}) as { score?: number | string; total?: number | string }
    setResult({ score: Number(row.score ?? 0), total: Number(row.total ?? 0) })
    toast.success(auto ? 'Time is up. Your answers were submitted.' : 'Quiz submitted')
    setSubmitting(false)
    router.refresh()
  }, [quizId, router])

  useEffect(() => {
    if (secondsLeft === 0 && !submittedRef.current) void submit(true)
  }, [secondsLeft, submit])

  const answered = Object.keys(answers).length

  if (result) {
    return (
      <div className="glass rounded-2xl p-8 text-center">
        <p className="text-sm text-muted-foreground">Your score</p>
        <p className="mt-2 font-display text-5xl font-semibold">{result.score} / {result.total}</p>
        <p className="mt-2 text-sm text-muted-foreground">{result.total ? Math.round((result.score / result.total) * 100) : 0}%</p>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="sticky top-16 z-20 flex items-center justify-between gap-3 rounded-xl border border-border bg-background/95 px-4 py-3 backdrop-blur">
        <p className="text-sm text-muted-foreground">{answered} of {questions.length} answered</p>
        <p className={`font-mono text-lg font-semibold ${secondsLeft <= 60 ? 'text-destructive' : ''}`} aria-live="off">{formatTime(secondsLeft)}</p>
      </div>

      {questions.map((question, index) => (
        <fieldset key={question.id} className="rounded-xl border border-border bg-card p-5">
          <legend className="sr-only">Question {index + 1}</legend>
          <p className="text-sm text-muted-foreground">Question {index + 1} · {question.marks} mark{question.marks === 1 ? '' : 's'}</p>
          <p className="mt-1 whitespace-pre-wrap font-medium">{question.question}</p>
          <div className="mt-4 grid gap-2">
            {question.options.map((option, optionIndex) => {
              const selected = answers[question.id] === optionIndex
              return (
                <label key={optionIndex} className={`flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 text-sm transition-colors ${selected ? 'border-primary bg-primary/10' : 'border-border hover:bg-muted/50'}`}>
                  <input type="radio" name={`q-${question.id}`} className="mt-0.5 size-4 accent-primary" checked={selected} onChange={() => setAnswers((current) => ({ ...current, [question.id]: optionIndex }))} />
                  <span><span className="mr-2 font-medium text-muted-foreground">{letters[optionIndex]}</span>{option}</span>
                </label>
              )
            })}
          </div>
        </fieldset>
      ))}

      <button
        type="button"
        disabled={submitting}
        onClick={() => {
          if (answered < questions.length && !window.confirm(`You have answered ${answered} of ${questions.length} questions. Submit anyway?`)) return
          void submit(false)
        }}
        className="inline-flex h-11 items-center justify-center gap-2 self-start rounded-full bg-primary px-6 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-60"
      >
        {submitting ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
        Submit quiz
      </button>
    </div>
  )
}
