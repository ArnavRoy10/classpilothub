'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { BellRing, CheckCircle2, Loader2, Phone, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import { PageHeader } from '@/components/app/page-header'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { createClient } from '@/lib/supabase/client'

type Row = {
  studentId: string
  name: string
  code: string
  batch: string
  guardianName: string | null
  guardianPhone: string | null
  streak: number
  alerted: boolean
}
type AttendanceRow = { student_id: string; batch_id: string | null; date?: string; status?: string }

function localDate(offsetDays = 0) {
  const date = new Date()
  date.setDate(date.getDate() + offsetDays)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

export default function AbsencesPage() {
  const supabase = useMemo(() => createClient(), [])
  const [date, setDate] = useState(() => localDate())
  const [rows, setRows] = useState<Row[]>([])
  const [loading, setLoading] = useState(true)
  const [sending, setSending] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    const absentResult = await supabase.from('attendance').select('student_id, batch_id').eq('date', date).eq('status', 'absent')
    if (absentResult.error) {
      toast.error(`Unable to load absences: ${absentResult.error.message}`)
      setRows([])
      setLoading(false)
      return
    }
    const absent = (absentResult.data ?? []) as AttendanceRow[]
    const batchOf = new Map<string, string | null>()
    for (const row of absent) if (!batchOf.has(row.student_id)) batchOf.set(row.student_id, row.batch_id)
    const ids = [...batchOf.keys()]
    if (!ids.length) { setRows([]); setLoading(false); return }

    const since = new Date(`${date}T00:00:00`)
    since.setDate(since.getDate() - 30)
    const sinceText = `${since.getFullYear()}-${String(since.getMonth() + 1).padStart(2, '0')}-${String(since.getDate()).padStart(2, '0')}`

    const [studentResult, batchResult, historyResult, alertResult] = await Promise.all([
      supabase.from('students').select('id, full_name, student_code, guardian_name, guardian_phone').in('id', ids),
      supabase.from('batches').select('id, name'),
      supabase.from('attendance').select('student_id, date, status').in('student_id', ids).gte('date', sinceText).lte('date', date).order('date', { ascending: false }),
      supabase.from('absence_alerts').select('student_id').eq('absent_date', date),
    ])

    const batchNames = new Map(((batchResult.data ?? []) as { id: string; name: string }[]).map((batch) => [batch.id, batch.name]))
    const history = new Map<string, { date: string; status: string }[]>()
    for (const row of (historyResult.data ?? []) as { student_id: string; date: string; status: string }[]) {
      history.set(row.student_id, [...(history.get(row.student_id) ?? []), { date: row.date, status: row.status }])
    }
    // Days missed in a row, counting back from the chosen date (days with no class recorded are skipped).
    const streakOf = (studentId: string) => {
      let count = 0
      for (const entry of history.get(studentId) ?? []) {
        if (entry.status === 'absent') count++
        else break
      }
      return count || 1
    }
    const alerted = new Set(((alertResult.data ?? []) as { student_id: string }[]).map((row) => row.student_id))

    const next: Row[] = ((studentResult.data ?? []) as { id: string; full_name: string; student_code: string; guardian_name: string | null; guardian_phone: string | null }[]).map((student) => ({
      studentId: student.id,
      name: student.full_name,
      code: student.student_code,
      batch: batchOf.get(student.id) ? batchNames.get(batchOf.get(student.id) as string) ?? '' : '',
      guardianName: student.guardian_name,
      guardianPhone: student.guardian_phone,
      streak: streakOf(student.id),
      alerted: alerted.has(student.id),
    }))
    next.sort((a, b) => b.streak - a.streak || a.name.localeCompare(b.name))
    setRows(next)
    setLoading(false)
  }, [date, supabase])

  useEffect(() => { void load() }, [load])

  async function sendAlerts(studentIds: string[] | null, key: string, force = false) {
    setSending(key)
    try {
      const response = await fetch('/api/absences/alert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date, studentIds: studentIds ?? undefined, force }),
      })
      const result = (await response.json().catch(() => null)) as { error?: string; alerted?: number; emails?: number; skippedNoEmail?: number } | null
      if (!response.ok) { toast.error(result?.error ?? 'Unable to send alerts'); return }
      if (!result?.emails) toast.message(result?.skippedNoEmail ? 'No email address is saved for these families, so nothing was sent.' : 'Everyone has already been alerted.')
      else toast.success(`Sent ${result.emails} email${result.emails === 1 ? '' : 's'} for ${result.alerted} student${result.alerted === 1 ? '' : 's'}`)
      await load()
    } catch {
      toast.error('Unable to send alerts')
    } finally {
      setSending(null)
    }
  }

  const pending = rows.filter((row) => !row.alerted)
  const watchlist = rows.filter((row) => row.streak >= 3).length

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Absent track"
        description="See who missed class and let their family know. Alerts also go out automatically every evening."
        actions={
          <Button onClick={() => sendAlerts(pending.map((row) => row.studentId), 'all')} disabled={!pending.length || sending !== null}>
            {sending === 'all' ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <BellRing data-icon="inline-start" />}
            Alert all ({pending.length})
          </Button>
        }
      />

      <div className="flex flex-wrap items-end gap-3">
        <div className="grid gap-2"><Label htmlFor="absence-date">Date</Label><Input id="absence-date" type="date" value={date} max={localDate()} onChange={(event) => event.target.value && setDate(event.target.value)} className="w-44" /></div>
        <Button variant="outline" onClick={() => setDate(localDate(-1))}>Yesterday</Button>
        <Button variant="outline" onClick={() => setDate(localDate())}>Today</Button>
        <Button variant="ghost" onClick={() => void load()}><RefreshCw data-icon="inline-start" />Refresh</Button>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <Card><CardHeader className="pb-2"><CardDescription>Absent</CardDescription><CardTitle className="text-2xl">{rows.length}</CardTitle></CardHeader></Card>
        <Card><CardHeader className="pb-2"><CardDescription>Family alerted</CardDescription><CardTitle className="text-2xl">{rows.length - pending.length}</CardTitle></CardHeader></Card>
        <Card><CardHeader className="pb-2"><CardDescription>Absent 3+ days in a row</CardDescription><CardTitle className="text-2xl">{watchlist}</CardTitle></CardHeader></Card>
      </div>

      {loading ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="animate-spin" />Loading absences…</div>
      ) : rows.length === 0 ? (
        <Card><CardContent className="py-10 text-center text-sm text-muted-foreground">No one was marked absent on this date. Mark attendance first if you have not yet.</CardContent></Card>
      ) : (
        <Card>
          <CardContent className="divide-y divide-border pt-6">
            {rows.map((row) => (
              <div key={row.studentId} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="font-medium">{row.name} <span className="text-sm font-normal text-muted-foreground">{row.code}</span></p>
                  <p className="text-xs text-muted-foreground">{row.batch || 'No batch'}{row.guardianName ? ` · ${row.guardianName}` : ''}</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Badge variant={row.streak >= 3 ? 'destructive' : 'secondary'}>{row.streak} day{row.streak === 1 ? '' : 's'} in a row</Badge>
                    {row.alerted && <Badge variant="outline"><CheckCircle2 className="size-3" /> Alerted</Badge>}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  {row.guardianPhone && <Button variant="outline" size="sm" render={<a href={`tel:${row.guardianPhone}`} />}><Phone data-icon="inline-start" />Call</Button>}
                  <Button size="sm" variant={row.alerted ? 'outline' : 'default'} disabled={sending !== null} onClick={() => sendAlerts([row.studentId], row.studentId, row.alerted)}>
                    {sending === row.studentId ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <BellRing data-icon="inline-start" />}
                    {row.alerted ? 'Alert again' : 'Send alert'}
                  </Button>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  )
}
