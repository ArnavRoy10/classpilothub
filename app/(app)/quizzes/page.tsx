'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowLeft, Loader2, Pencil, Plus, Save, Trash2, Trophy, X } from 'lucide-react'
import { toast } from 'sonner'
import { PageHeader } from '@/components/app/page-header'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { createClient } from '@/lib/supabase/client'

type Batch = { id: string; name: string }
type Status = 'draft' | 'published' | 'closed'
type Quiz = { id: string; title: string; description: string | null; batch_id: string | null; duration_minutes: number; status: Status; created_at: string; question_count: number | null }
type DraftQuestion = { key: string; question: string; options: string[]; correct: number; marks: string }
type DraftQuiz = { title: string; description: string; batch_id: string; duration_minutes: string; status: Status }
type Attempt = { id: string; student_id: string; score: number | string; total: number | string; submitted_at: string }
type View = 'list' | 'edit' | 'results'

const MAX_QUESTIONS = 100
const selectClass = 'h-9 rounded-md border border-input bg-background px-3 text-sm'
const letters = ['A', 'B', 'C', 'D']
const statusLabels: Record<Status, string> = { draft: 'Draft', published: 'Published', closed: 'Closed' }

const newQuestion = (): DraftQuestion => ({ key: crypto.randomUUID(), question: '', options: ['', '', '', ''], correct: 0, marks: '1' })
const emptyDraft: DraftQuiz = { title: '', description: '', batch_id: '', duration_minutes: '30', status: 'draft' }

export default function QuizzesPage() {
  const supabase = useMemo(() => createClient(), [])
  const [view, setView] = useState<View>('list')
  const [quizzes, setQuizzes] = useState<Quiz[]>([])
  const [batches, setBatches] = useState<Batch[]>([])
  const [attemptCounts, setAttemptCounts] = useState<Record<string, number>>({})
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)

  const [editingId, setEditingId] = useState<string | null>(null)
  const [draft, setDraft] = useState<DraftQuiz>(emptyDraft)
  const [questions, setQuestions] = useState<DraftQuestion[]>([newQuestion()])
  const [countInput, setCountInput] = useState('1')
  const [locked, setLocked] = useState(false)

  const [resultsQuiz, setResultsQuiz] = useState<Quiz | null>(null)
  const [attempts, setAttempts] = useState<Attempt[]>([])
  const [studentNames, setStudentNames] = useState<Map<string, string>>(new Map())

  // Keeps the "Number of questions" box in step when questions are added or removed one by one.
  useEffect(() => { setCountInput(String(questions.length)) }, [questions.length])

  const load = useCallback(async () => {
    setLoading(true)
    const quizFields = 'id, title, description, batch_id, duration_minutes, status, created_at'

    async function fetchQuizzes(): Promise<{ error: { message: string } | null; data: Quiz[] }> {
      // Each quiz comes back with the number of questions inside it, so a group of 10 shows as one card.
      const withCount = await supabase.from('quizzes').select(`${quizFields}, quiz_questions(count)`).order('created_at', { ascending: false })
      if (!withCount.error) {
        const rows = (withCount.data ?? []) as unknown as (Omit<Quiz, 'question_count'> & { quiz_questions?: { count: number }[] })[]
        return { error: null, data: rows.map(({ quiz_questions, ...quiz }) => ({ ...quiz, question_count: quiz_questions?.[0]?.count ?? 0 })) }
      }
      const plain = await supabase.from('quizzes').select(quizFields).order('created_at', { ascending: false })
      const rows = (plain.data ?? []) as unknown as Omit<Quiz, 'question_count'>[]
      return { error: plain.error, data: rows.map((quiz) => ({ ...quiz, question_count: null })) }
    }

    const [quizResult, batchResult, attemptResult] = await Promise.all([
      fetchQuizzes(),
      supabase.from('batches').select('id, name').order('name'),
      supabase.from('quiz_attempts').select('quiz_id'),
    ])
    if (quizResult.error) toast.error(`Unable to load quizzes: ${quizResult.error.message}`)
    setQuizzes(quizResult.data)
    setBatches((batchResult.data ?? []) as Batch[])
    const counts: Record<string, number> = {}
    for (const row of (attemptResult.data ?? []) as { quiz_id: string }[]) counts[row.quiz_id] = (counts[row.quiz_id] ?? 0) + 1
    setAttemptCounts(counts)
    setLoading(false)
  }, [supabase])

  useEffect(() => { void load() }, [load])

  const batchNames = useMemo(() => new Map(batches.map((batch) => [batch.id, batch.name])), [batches])

  function startCreate() {
    setEditingId(null)
    setDraft(emptyDraft)
    setQuestions([newQuestion()])
    setLocked(false)
    setView('edit')
  }

  async function startEdit(quiz: Quiz) {
    const questionResult = await supabase.from('quiz_questions').select('id, position, question, options, marks').eq('quiz_id', quiz.id).order('position')
    if (questionResult.error) { toast.error('Unable to open this quiz'); return }
    const questionIds = ((questionResult.data ?? []) as { id: string }[]).map((row) => row.id)
    const keyResult = questionIds.length
      ? await supabase.from('quiz_answer_keys').select('question_id, correct_index').in('question_id', questionIds)
      : { data: [] as { question_id: string; correct_index: number }[] }
    const keys = new Map(((keyResult.data ?? []) as { question_id: string; correct_index: number }[]).map((key) => [key.question_id, key.correct_index]))
    const loaded: DraftQuestion[] = ((questionResult.data ?? []) as { id: string; question: string; options: unknown; marks: number | string }[]).map((row) => {
      const options = Array.isArray(row.options) ? (row.options as unknown[]).map(String) : []
      while (options.length < 4) options.push('')
      return { key: row.id, question: row.question, options: options.slice(0, 4), correct: keys.get(row.id) ?? 0, marks: String(row.marks) }
    })
    setEditingId(quiz.id)
    setDraft({ title: quiz.title, description: quiz.description ?? '', batch_id: quiz.batch_id ?? '', duration_minutes: String(quiz.duration_minutes), status: quiz.status })
    setQuestions(loaded.length ? loaded : [newQuestion()])
    // Once students have answered, the questions are frozen so their scores stay meaningful.
    setLocked((attemptCounts[quiz.id] ?? 0) > 0)
    setView('edit')
  }

  function updateQuestion(key: string, change: Partial<DraftQuestion>) {
    setQuestions((current) => current.map((question) => (question.key === key ? { ...question, ...change } : question)))
  }
  function updateOption(key: string, index: number, value: string) {
    setQuestions((current) => current.map((question) => (question.key === key ? { ...question, options: question.options.map((option, i) => (i === index ? value : option)) } : question)))
  }

  // Makes the quiz hold exactly N questions: adds blank ones in one go, or trims from the end.
  function applyCount() {
    const target = Math.round(Number(countInput))
    if (!Number.isFinite(target) || target < 1 || target > MAX_QUESTIONS) {
      toast.error(`Enter a number from 1 to ${MAX_QUESTIONS}`)
      setCountInput(String(questions.length))
      return
    }
    if (target === questions.length) return
    if (target > questions.length) {
      setQuestions((current) => [...current, ...Array.from({ length: target - current.length }, newQuestion)])
      return
    }
    const removed = questions.slice(target)
    const hasContent = removed.some((question) => question.question.trim() || question.options.some((option) => option.trim()))
    if (hasContent && !window.confirm(`Remove the last ${removed.length} question${removed.length === 1 ? '' : 's'}? Anything typed in them will be lost.`)) {
      setCountInput(String(questions.length))
      return
    }
    setQuestions((current) => current.slice(0, target))
  }

  async function saveQuiz(event: React.FormEvent) {
    event.preventDefault()
    const title = draft.title.trim()
    const duration = Math.round(Number(draft.duration_minutes))
    if (title.length < 2) { toast.error('Enter a quiz title'); return }
    if (!Number.isFinite(duration) || duration < 1 || duration > 300) { toast.error('Duration must be between 1 and 300 minutes'); return }

    // Check and tidy the questions (blank options are dropped, the right answer is re-pointed).
    const prepared: { id: string; position: number; question: string; options: string[]; marks: number; correct: number }[] = []
    if (!locked) {
      for (const [index, question] of questions.entries()) {
        const text = question.question.trim()
        const kept = question.options.map((option, optionIndex) => ({ text: option.trim(), optionIndex })).filter((option) => option.text)
        const marks = Number(question.marks)
        if (text.length < 2) { toast.error(`Question ${index + 1}: write the question`); return }
        if (kept.length < 2) { toast.error(`Question ${index + 1}: add at least two options`); return }
        const correct = kept.findIndex((option) => option.optionIndex === question.correct)
        if (correct === -1) { toast.error(`Question ${index + 1}: choose the correct answer`); return }
        if (!Number.isFinite(marks) || marks < 0 || marks > 100) { toast.error(`Question ${index + 1}: marks must be 0 to 100`); return }
        prepared.push({ id: question.key, position: index, question: text, options: kept.map((option) => option.text), marks, correct })
      }
      if (draft.status === 'published' && prepared.length === 0) { toast.error('Add at least one question before publishing'); return }
    }

    setSaving(true)
    const organization = await supabase.rpc('current_user_organization_id')
    if (organization.error || !organization.data) { toast.error('Unable to identify your organization'); setSaving(false); return }
    const organizationId = organization.data as string

    const quizFieldsToSave = { title, description: draft.description.trim() || null, batch_id: draft.batch_id || null, duration_minutes: duration, status: draft.status }
    const quizId = editingId ?? crypto.randomUUID()
    const quizResult = editingId
      ? await supabase.from('quizzes').update(quizFieldsToSave).eq('id', quizId)
      : await supabase.from('quizzes').insert({ id: quizId, organization_id: organizationId, ...quizFieldsToSave })
    if (quizResult.error) { toast.error(`Unable to save quiz: ${quizResult.error.message}`); setSaving(false); return }

    if (!locked) {
      // Replace the question set (the answer keys are removed with their questions).
      const removal = await supabase.from('quiz_questions').delete().eq('quiz_id', quizId)
      if (removal.error) { toast.error(`Unable to update questions: ${removal.error.message}`); setSaving(false); return }
      if (prepared.length) {
        const questionResult = await supabase.from('quiz_questions').insert(prepared.map((question) => ({ id: question.id, quiz_id: quizId, organization_id: organizationId, position: question.position, question: question.question, options: question.options, marks: question.marks })))
        if (questionResult.error) { toast.error(`Unable to save questions: ${questionResult.error.message}`); setSaving(false); return }
        const keyResult = await supabase.from('quiz_answer_keys').insert(prepared.map((question) => ({ question_id: question.id, organization_id: organizationId, correct_index: question.correct })))
        if (keyResult.error) { toast.error(`Unable to save answers: ${keyResult.error.message}`); setSaving(false); return }
      }
    }

    const savedCount = locked ? null : prepared.length
    toast.success(`${editingId ? 'Quiz updated' : 'Quiz created'}${savedCount !== null ? ` with ${savedCount} question${savedCount === 1 ? '' : 's'}` : ''}`)
    setSaving(false)
    setView('list')
    await load()
  }

  async function setStatus(quiz: Quiz, status: Status) {
    if (status === 'published') {
      const { count } = await supabase.from('quiz_questions').select('id', { count: 'exact', head: true }).eq('quiz_id', quiz.id)
      if (!count) { toast.error('Add questions before publishing'); return }
    }
    const { error } = await supabase.from('quizzes').update({ status }).eq('id', quiz.id)
    if (error) toast.error('Unable to change the status')
    else { toast.success(status === 'published' ? 'Quiz published' : status === 'closed' ? 'Quiz closed' : 'Moved back to draft'); await load() }
  }

  async function removeQuiz(quiz: Quiz) {
    if (!window.confirm(`Delete "${quiz.title}" and all its results?`)) return
    const { error } = await supabase.from('quizzes').delete().eq('id', quiz.id)
    if (error) toast.error('Unable to delete quiz')
    else { toast.success('Quiz deleted'); await load() }
  }

  async function openResults(quiz: Quiz) {
    const { data, error } = await supabase.from('quiz_attempts').select('id, student_id, score, total, submitted_at').eq('quiz_id', quiz.id).order('score', { ascending: false })
    if (error) { toast.error('Unable to load results'); return }
    const rows = (data ?? []) as Attempt[]
    const ids = [...new Set(rows.map((row) => row.student_id))]
    const names = new Map<string, string>()
    if (ids.length) {
      const students = await supabase.from('students').select('id, full_name').in('id', ids)
      for (const student of (students.data ?? []) as { id: string; full_name: string }[]) names.set(student.id, student.full_name)
    }
    setStudentNames(names)
    setAttempts(rows)
    setResultsQuiz(quiz)
    setView('results')
  }

  if (view === 'results' && resultsQuiz) {
    const average = attempts.length ? attempts.reduce((sum, row) => sum + (Number(row.total) ? (Number(row.score) / Number(row.total)) * 100 : 0), 0) / attempts.length : 0
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title={resultsQuiz.title} description="Scores of every student who took this quiz." actions={<Button variant="outline" onClick={() => setView('list')}><ArrowLeft data-icon="inline-start" />Back to quizzes</Button>} />
        <div className="grid gap-4 sm:grid-cols-3">
          <Card><CardHeader className="pb-2"><CardDescription>Students who took it</CardDescription><CardTitle className="text-2xl">{attempts.length}</CardTitle></CardHeader></Card>
          <Card><CardHeader className="pb-2"><CardDescription>Average score</CardDescription><CardTitle className="text-2xl">{attempts.length ? `${Math.round(average)}%` : '—'}</CardTitle></CardHeader></Card>
          <Card><CardHeader className="pb-2"><CardDescription>Top score</CardDescription><CardTitle className="text-2xl">{attempts[0] ? `${Number(attempts[0].score)} / ${Number(attempts[0].total)}` : '—'}</CardTitle></CardHeader></Card>
        </div>
        {attempts.length === 0 ? (
          <Card><CardContent className="py-10 text-center text-sm text-muted-foreground">No one has taken this quiz yet.</CardContent></Card>
        ) : (
          <Card>
            <CardContent className="divide-y divide-border pt-6">
              {attempts.map((attempt, index) => {
                const percent = Number(attempt.total) ? Math.round((Number(attempt.score) / Number(attempt.total)) * 100) : 0
                return (
                  <div key={attempt.id} className="flex items-center justify-between gap-3 py-3">
                    <div className="flex items-center gap-3">
                      <span className="grid size-8 place-items-center rounded-full bg-primary/10 text-sm font-semibold text-primary">{index === 0 ? <Trophy className="size-4" /> : index + 1}</span>
                      <div>
                        <p className="font-medium">{studentNames.get(attempt.student_id) ?? 'Student'}</p>
                        <p className="text-xs text-muted-foreground">{new Date(attempt.submitted_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</p>
                      </div>
                    </div>
                    <div className="text-right"><p className="font-semibold">{Number(attempt.score)} / {Number(attempt.total)}</p><p className="text-xs text-muted-foreground">{percent}%</p></div>
                  </div>
                )
              })}
            </CardContent>
          </Card>
        )}
      </div>
    )
  }

  if (view === 'edit') {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title={editingId ? 'Edit quiz' : 'New quiz'} description="Write multiple-choice questions. Students are marked automatically." actions={<Button variant="outline" onClick={() => setView('list')}><ArrowLeft data-icon="inline-start" />Back to quizzes</Button>} />
        <form onSubmit={saveQuiz} className="flex flex-col gap-6">
          <Card>
            <CardHeader><CardTitle>Quiz details</CardTitle></CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-2">
              <div className="grid gap-2 sm:col-span-2"><Label htmlFor="quiz-title">Title</Label><Input id="quiz-title" required value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} /></div>
              <div className="grid gap-2 sm:col-span-2"><Label htmlFor="quiz-description">Instructions (optional)</Label><Textarea id="quiz-description" rows={2} value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} /></div>
              <div className="grid gap-2"><Label htmlFor="quiz-batch">For</Label><select id="quiz-batch" className={selectClass} value={draft.batch_id} onChange={(event) => setDraft({ ...draft, batch_id: event.target.value })}><option value="">All students</option>{batches.map((batch) => <option key={batch.id} value={batch.id}>{batch.name}</option>)}</select></div>
              <div className="grid gap-2"><Label htmlFor="quiz-duration">Time limit (minutes)</Label><Input id="quiz-duration" type="number" min="1" max="300" required value={draft.duration_minutes} onChange={(event) => setDraft({ ...draft, duration_minutes: event.target.value })} /></div>
              <div className="grid gap-2">
                <Label htmlFor="quiz-count">Number of questions</Label>
                <div className="flex gap-2">
                  <Input id="quiz-count" type="number" min="1" max={MAX_QUESTIONS} disabled={locked} value={countInput} onChange={(event) => setCountInput(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); applyCount() } }} />
                  <Button type="button" variant="outline" disabled={locked} onClick={applyCount}>Set</Button>
                </div>
                <p className="text-xs text-muted-foreground">Type 10 and press Set to get 10 blank questions at once. They are saved together as one quiz.</p>
              </div>
              <div className="grid gap-2"><Label htmlFor="quiz-status">Status</Label><select id="quiz-status" className={selectClass} value={draft.status} onChange={(event) => setDraft({ ...draft, status: event.target.value as Status })}>{(Object.keys(statusLabels) as Status[]).map((status) => <option key={status} value={status}>{statusLabels[status]}{status === 'published' ? ' (students can take it)' : ''}</option>)}</select></div>
            </CardContent>
          </Card>

          {locked && <Card><CardContent className="py-4 text-sm text-muted-foreground">Students have already answered this quiz, so its questions can no longer be changed. You can still change the details and the status above.</CardContent></Card>}

          {questions.map((question, index) => (
            <Card key={question.key} className={locked ? 'opacity-70' : undefined}>
              <CardHeader className="flex flex-row items-center justify-between gap-3">
                <CardTitle className="text-base">Question {index + 1} <span className="font-normal text-muted-foreground">of {questions.length}</span></CardTitle>
                {!locked && questions.length > 1 && <Button type="button" size="icon" variant="ghost" aria-label={`Remove question ${index + 1}`} onClick={() => setQuestions((current) => current.filter((item) => item.key !== question.key))}><Trash2 /></Button>}
              </CardHeader>
              <CardContent className="grid gap-4">
                <div className="grid gap-2"><Label htmlFor={`q-${question.key}`}>Question</Label><Textarea id={`q-${question.key}`} rows={2} disabled={locked} value={question.question} onChange={(event) => updateQuestion(question.key, { question: event.target.value })} /></div>
                <div className="grid gap-2">
                  <Label>Options (tick the correct one)</Label>
                  {question.options.map((option, optionIndex) => (
                    <div key={optionIndex} className="flex items-center gap-2">
                      <input type="radio" name={`correct-${question.key}`} aria-label={`Option ${letters[optionIndex]} is correct`} className="size-4 accent-primary" disabled={locked} checked={question.correct === optionIndex} onChange={() => updateQuestion(question.key, { correct: optionIndex })} />
                      <span className="w-5 text-sm font-medium text-muted-foreground">{letters[optionIndex]}</span>
                      <Input aria-label={`Option ${letters[optionIndex]}`} disabled={locked} value={option} onChange={(event) => updateOption(question.key, optionIndex, event.target.value)} />
                    </div>
                  ))}
                </div>
                <div className="grid max-w-32 gap-2"><Label htmlFor={`m-${question.key}`}>Marks</Label><Input id={`m-${question.key}`} type="number" min="0" step="0.5" disabled={locked} value={question.marks} onChange={(event) => updateQuestion(question.key, { marks: event.target.value })} /></div>
              </CardContent>
            </Card>
          ))}

          <div className="flex flex-wrap gap-2">
            {!locked && <Button type="button" variant="outline" onClick={() => setQuestions((current) => [...current, newQuestion()])}><Plus data-icon="inline-start" />Add question</Button>}
            <Button type="submit" disabled={saving}>{saving ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <Save data-icon="inline-start" />}{editingId ? 'Save changes' : 'Create quiz'}</Button>
            <Button type="button" variant="outline" onClick={() => setView('list')}><X data-icon="inline-start" />Cancel</Button>
          </div>
        </form>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Quizzes" description="Online MCQ tests that mark themselves. Students take them from their portal." actions={<Button onClick={startCreate}><Plus data-icon="inline-start" />New quiz</Button>} />
      {loading ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="animate-spin" />Loading quizzes…</div>
      ) : quizzes.length === 0 ? (
        <Card><CardContent className="py-10 text-center text-sm text-muted-foreground">No quizzes yet. Create one, then publish it for your students.</CardContent></Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {quizzes.map((quiz) => (
            <Card key={quiz.id}>
              <CardHeader className="flex flex-row items-start justify-between gap-3">
                <div>
                  <CardTitle className="text-base">{quiz.title}</CardTitle>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {quiz.question_count !== null && <>{quiz.question_count} question{quiz.question_count === 1 ? '' : 's'} · </>}
                    {quiz.duration_minutes} min · {batchNames.get(quiz.batch_id ?? '') ?? 'All students'} · {attemptCounts[quiz.id] ?? 0} attempt{(attemptCounts[quiz.id] ?? 0) === 1 ? '' : 's'}
                  </p>
                </div>
                <Badge variant={quiz.status === 'published' ? 'default' : 'secondary'}>{statusLabels[quiz.status]}</Badge>
              </CardHeader>
              <CardContent className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => startEdit(quiz)}><Pencil data-icon="inline-start" />Edit</Button>
                <Button size="sm" variant="outline" onClick={() => openResults(quiz)}><Trophy data-icon="inline-start" />Results</Button>
                {quiz.status !== 'published' && <Button size="sm" onClick={() => setStatus(quiz, 'published')}>Publish</Button>}
                {quiz.status === 'published' && <Button size="sm" variant="outline" onClick={() => setStatus(quiz, 'closed')}>Close</Button>}
                <Button size="icon" variant="ghost" aria-label={`Delete ${quiz.title}`} onClick={() => removeQuiz(quiz)}><Trash2 /></Button>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  )
}
