'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Loader2, Pencil, Plus, Save, Trash2, X } from 'lucide-react'
import { toast } from 'sonner'
import { PageHeader } from '@/components/app/page-header'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { createClient } from '@/lib/supabase/client'

type Expense = {
  id: string
  spent_on: string
  category: string
  amount: number | string
  paid_to: string | null
  payment_mode: string | null
  notes: string | null
}
type FormState = { spent_on: string; category: string; amount: string; paid_to: string; payment_mode: string; notes: string }

const CATEGORIES = ['Rent', 'Salaries', 'Electricity', 'Internet', 'Stationery', 'Marketing', 'Maintenance', 'Travel', 'Other']
const MODES = ['Cash', 'UPI', 'Bank transfer', 'Card', 'Cheque']
const selectClass = 'h-9 rounded-md border border-input bg-background px-3 text-sm'

const rupees = (value: number) => `₹${value.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`

function today() {
  const date = new Date()
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function monthRange(month: string) {
  const [year, number] = month.split('-').map(Number)
  const next = number === 12 ? `${year + 1}-01-01` : `${year}-${String(number + 1).padStart(2, '0')}-01`
  return { start: `${month}-01`, next }
}

const emptyForm = (): FormState => ({ spent_on: today(), category: CATEGORIES[0], amount: '', paid_to: '', payment_mode: MODES[0], notes: '' })

export default function ExpensesPage() {
  const supabase = useMemo(() => createClient(), [])
  const [month, setMonth] = useState(() => today().slice(0, 7))
  const [expenses, setExpenses] = useState<Expense[]>([])
  const [collected, setCollected] = useState<number | null>(null)
  const [form, setForm] = useState<FormState>(emptyForm)
  const [open, setOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    const { start, next } = monthRange(month)
    const [expenseResult, paymentResult] = await Promise.all([
      supabase.from('expenses').select('id, spent_on, category, amount, paid_to, payment_mode, notes').gte('spent_on', start).lt('spent_on', next).order('spent_on', { ascending: false }),
      supabase.from('payments').select('amount').gte('created_at', start).lt('created_at', next),
    ])
    if (expenseResult.error) toast.error(`Unable to load expenses: ${expenseResult.error.message}`)
    setExpenses((expenseResult.data ?? []) as Expense[])
    // Fees collected is only a bonus figure: if the payments table cannot be read, simply hide it.
    setCollected(paymentResult.error ? null : ((paymentResult.data ?? []) as { amount: number | string }[]).reduce((sum, row) => sum + Number(row.amount), 0))
    setLoading(false)
  }, [month, supabase])

  useEffect(() => { void load() }, [load])

  const total = useMemo(() => expenses.reduce((sum, expense) => sum + Number(expense.amount), 0), [expenses])
  const byCategory = useMemo(() => {
    const totals = new Map<string, number>()
    for (const expense of expenses) totals.set(expense.category, (totals.get(expense.category) ?? 0) + Number(expense.amount))
    return [...totals.entries()].sort((a, b) => b[1] - a[1])
  }, [expenses])

  function startCreate() { setEditingId(null); setForm(emptyForm()); setOpen(true) }
  function startEdit(expense: Expense) {
    setEditingId(expense.id)
    setForm({ spent_on: expense.spent_on, category: expense.category, amount: String(expense.amount), paid_to: expense.paid_to ?? '', payment_mode: expense.payment_mode ?? MODES[0], notes: expense.notes ?? '' })
    setOpen(true)
  }

  async function save(event: React.FormEvent) {
    event.preventDefault()
    const amount = Number(form.amount)
    if (!Number.isFinite(amount) || amount <= 0 || amount > 10_000_000) { toast.error('Enter a valid amount'); return }
    if (!form.spent_on) { toast.error('Choose the date'); return }
    setSaving(true)
    const payload = {
      spent_on: form.spent_on,
      category: form.category,
      amount,
      paid_to: form.paid_to.trim() || null,
      payment_mode: form.payment_mode,
      notes: form.notes.trim() || null,
    }
    let message: string | null = null
    if (editingId) {
      const result = await supabase.from('expenses').update(payload).eq('id', editingId)
      message = result.error?.message ?? null
    } else {
      const organization = await supabase.rpc('current_user_organization_id')
      if (organization.error || !organization.data) { toast.error('Unable to identify your organization'); setSaving(false); return }
      const result = await supabase.from('expenses').insert({ ...payload, organization_id: organization.data })
      message = result.error?.message ?? null
    }
    if (message) toast.error(`Unable to save expense: ${message}`)
    else {
      toast.success(editingId ? 'Expense updated' : 'Expense added')
      setOpen(false)
      // Show the month the expense belongs to.
      if (form.spent_on.slice(0, 7) !== month) setMonth(form.spent_on.slice(0, 7))
      else await load()
    }
    setSaving(false)
  }

  async function remove(id: string) {
    if (!window.confirm('Delete this expense?')) return
    const { error } = await supabase.from('expenses').delete().eq('id', id)
    if (error) toast.error('Unable to delete expense')
    else { toast.success('Expense deleted'); await load() }
  }

  const topCategoryTotal = byCategory[0]?.[1] ?? 0

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Expenses"
        description="Track what your center spends and see what is left after expenses."
        actions={<Button onClick={startCreate}><Plus data-icon="inline-start" />Add expense</Button>}
      />

      {open && (
        <Card>
          <CardHeader>
            <CardTitle>{editingId ? 'Edit expense' : 'New expense'}</CardTitle>
            <CardDescription>Rent, salaries, bills, stationery and anything else you pay for.</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={save} className="grid gap-4 sm:grid-cols-2">
              <div className="grid gap-2"><Label htmlFor="expense-date">Date</Label><Input id="expense-date" type="date" required value={form.spent_on} onChange={(event) => setForm({ ...form, spent_on: event.target.value })} /></div>
              <div className="grid gap-2"><Label htmlFor="expense-category">Category</Label><select id="expense-category" className={selectClass} value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value })}>{CATEGORIES.map((category) => <option key={category} value={category}>{category}</option>)}</select></div>
              <div className="grid gap-2"><Label htmlFor="expense-amount">Amount (₹)</Label><Input id="expense-amount" type="number" inputMode="decimal" min="0" step="0.01" required value={form.amount} onChange={(event) => setForm({ ...form, amount: event.target.value })} /></div>
              <div className="grid gap-2"><Label htmlFor="expense-mode">Paid by</Label><select id="expense-mode" className={selectClass} value={form.payment_mode} onChange={(event) => setForm({ ...form, payment_mode: event.target.value })}>{MODES.map((mode) => <option key={mode} value={mode}>{mode}</option>)}</select></div>
              <div className="grid gap-2 sm:col-span-2"><Label htmlFor="expense-paid-to">Paid to (optional)</Label><Input id="expense-paid-to" placeholder="Landlord, electricity board, vendor…" value={form.paid_to} onChange={(event) => setForm({ ...form, paid_to: event.target.value })} /></div>
              <div className="grid gap-2 sm:col-span-2"><Label htmlFor="expense-notes">Notes (optional)</Label><Textarea id="expense-notes" rows={2} value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} /></div>
              <div className="flex gap-2 sm:col-span-2">
                <Button type="submit" disabled={saving}>{saving ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <Save data-icon="inline-start" />}{editingId ? 'Save changes' : 'Add expense'}</Button>
                <Button type="button" variant="outline" onClick={() => setOpen(false)}><X data-icon="inline-start" />Cancel</Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      <div className="flex flex-wrap items-end gap-3">
        <div className="grid gap-2"><Label htmlFor="expense-month">Month</Label><Input id="expense-month" type="month" value={month} onChange={(event) => event.target.value && setMonth(event.target.value)} className="w-44" /></div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card><CardHeader className="pb-2"><CardDescription>Spent this month</CardDescription><CardTitle className="text-2xl">{rupees(total)}</CardTitle></CardHeader></Card>
        <Card><CardHeader className="pb-2"><CardDescription>Fees collected</CardDescription><CardTitle className="text-2xl">{collected === null ? '—' : rupees(collected)}</CardTitle></CardHeader></Card>
        <Card><CardHeader className="pb-2"><CardDescription>Left after expenses</CardDescription><CardTitle className={`text-2xl ${collected !== null && collected - total < 0 ? 'text-destructive' : ''}`}>{collected === null ? '—' : rupees(collected - total)}</CardTitle></CardHeader></Card>
        <Card><CardHeader className="pb-2"><CardDescription>Entries</CardDescription><CardTitle className="text-2xl">{expenses.length}</CardTitle></CardHeader></Card>
      </div>

      {loading ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="animate-spin" />Loading expenses…</div>
      ) : expenses.length === 0 ? (
        <Card><CardContent className="py-10 text-center text-sm text-muted-foreground">No expenses in this month. Add one to start tracking.</CardContent></Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
          <Card>
            <CardHeader><CardTitle className="text-base">Expenses</CardTitle></CardHeader>
            <CardContent className="divide-y divide-border">
              {expenses.map((expense) => (
                <div key={expense.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="font-medium">{rupees(Number(expense.amount))} <span className="text-sm font-normal text-muted-foreground">· {expense.category}</span></p>
                    <p className="text-xs text-muted-foreground">{new Date(`${expense.spent_on}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}{expense.paid_to ? ` · ${expense.paid_to}` : ''}{expense.payment_mode ? ` · ${expense.payment_mode}` : ''}</p>
                    {expense.notes && <p className="mt-1 text-xs text-muted-foreground">{expense.notes}</p>}
                  </div>
                  <div className="flex gap-1">
                    <Button size="icon" variant="ghost" aria-label="Edit expense" onClick={() => startEdit(expense)}><Pencil /></Button>
                    <Button size="icon" variant="ghost" aria-label="Delete expense" onClick={() => remove(expense.id)}><Trash2 /></Button>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle className="text-base">By category</CardTitle></CardHeader>
            <CardContent className="flex flex-col gap-3">
              {byCategory.map(([category, amount]) => (
                <div key={category} className="grid gap-1">
                  <div className="flex items-center justify-between text-sm"><span>{category}</span><Badge variant="secondary">{rupees(amount)}</Badge></div>
                  <div className="h-2 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{ width: `${topCategoryTotal ? Math.max((amount / topCategoryTotal) * 100, 4) : 0}%` }} /></div>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  )
}
