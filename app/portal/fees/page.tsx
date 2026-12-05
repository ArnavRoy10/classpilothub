import { getUserContext } from '@/lib/supabase/user-context'
import { createClient } from '@/lib/supabase/server'
import { getAdminClient } from '@/lib/supabase/admin'
import { isOrgRazorpayConnected } from '@/lib/org-razorpay'
import { PortalHeader, PortalTable, EmptyState, StatusPill, formatDate, money, StatCard } from '@/components/portal/portal-shell'
import { PayFeeButton } from '@/components/portal/pay-fee-button'

export default async function PortalFeesPage() {
  const context = await getUserContext()
  const supabase = await createClient()

  const { data: profile } = await supabase.from('profiles').select('student_id').eq('id', context!.userId).maybeSingle()
  const { data: links } = await supabase.from('parent_student_links').select('student_id').eq('parent_profile_id', context!.userId)
  const ids = [...new Set([...(links ?? []).map((x) => x.student_id), ...(profile?.student_id ? [profile.student_id] : [])])]

  const { data: fees } = ids.length
    ? await supabase.from('student_fees').select('id,amount,status,due_date,billing_month').in('student_id', ids).order('due_date')
    : { data: [] as any[] }
  const feeIds = (fees ?? []).map((f) => f.id)
  const { data: payments } = feeIds.length
    ? await supabase.from('payments').select('student_fee_id,amount,payment_date').in('student_fee_id', feeIds).order('payment_date', { ascending: false })
    : { data: [] as any[] }

  const paid = (payments ?? []).reduce((sum, p) => sum + Number(p.amount), 0)
  const total = (fees ?? []).reduce((sum, f) => sum + Number(f.amount), 0)

  // What is still unpaid on each fee (a fee can be part-paid).
  const paidByFee = new Map<string, number>()
  for (const payment of payments ?? []) paidByFee.set(payment.student_fee_id, (paidByFee.get(payment.student_fee_id) ?? 0) + Number(payment.amount))
  const remainingOf = (fee: { id: string; amount: number | string }) => Math.round((Number(fee.amount) - (paidByFee.get(fee.id) ?? 0)) * 100) / 100

  // The Pay button only appears when this center has connected its own Razorpay account.
  const canPay = await isOrgRazorpayConnected(getAdminClient(), context!.organization.id)

  // Automatic monthly invoices are named by month; manual ones keep the short id.
  const labelOf = (fee: { id: string; billing_month?: string | null }) => fee.billing_month ? `Monthly fee · ${new Date(`${fee.billing_month}T00:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' })}` : fee.id.slice(0, 8)
  const labelById = new Map((fees ?? []).map((fee: any) => [fee.id, labelOf(fee)]))

  return (
    <>
      <PortalHeader title="Fees" description={canPay ? 'Your fee balances and payment history. Pay with any UPI app, UPI ID, net banking, wallet or card.' : 'Read-only fee balances and payment history.'} />
      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label="Total fee" value={money(total)} />
        <StatCard label="Amount paid" value={money(paid)} />
        <StatCard label="Remaining" value={money(Math.max(total - paid, 0))} />
      </div>
      <div className="mt-6 space-y-6">
        {fees?.length ? (
          <>
            <PortalTable
              headers={canPay ? ['Fee', 'Due date', 'Status', 'Amount', 'Pay'] : ['Fee', 'Due date', 'Status', 'Amount']}
              rows={fees.map((fee) => {
                const row: React.ReactNode[] = [labelOf(fee), formatDate(fee.due_date), <StatusPill key={fee.id}>{fee.status}</StatusPill>, money(Number(fee.amount))]
                if (canPay) {
                  const remaining = remainingOf(fee)
                  row.push(fee.status !== 'paid' && remaining >= 1 ? <PayFeeButton key={`pay-${fee.id}`} feeId={fee.id} amountText={money(remaining)} /> : '—')
                }
                return row
              })}
            />
            <section>
              <h2 className="mb-3 font-display text-lg font-semibold">Payment history</h2>
              {payments?.length ? (
                <PortalTable headers={['Date', 'Amount', 'Fee']} rows={payments.map((payment) => [formatDate(payment.payment_date), money(Number(payment.amount)), labelById.get(payment.student_fee_id) ?? payment.student_fee_id.slice(0, 8)])} />
              ) : (
                <EmptyState text="No payments recorded yet." />
              )}
            </section>
          </>
        ) : (
          <EmptyState text="No fee records are available." />
        )}
      </div>
    </>
  )
}
