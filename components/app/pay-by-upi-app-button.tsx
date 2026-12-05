'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { Loader2, Smartphone } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { formatINR, type PlanId } from '@/lib/plans'
import { getRazorpay, loadRazorpayScript, upiFirstConfig } from '@/lib/razorpay-client'

type OrderResult = { keyId?: string; orderId?: string; amount?: number; currency?: string; description?: string; error?: string; detail?: string | null }
type Status = { kind?: string; periodEnd?: string | null }

async function readStatus(): Promise<Status> {
  const response = await fetch('/api/billing/status', { cache: 'no-store' })
  return (await response.json()) as Status
}

// One-month payment through Razorpay's checkout with UPI first: pick an installed UPI app (Google Pay, PhonePe,
// Paytm, BHIM) or enter a UPI ID. The plan is activated by the webhook once the payment is confirmed.
export function PayByUpiAppButton({ plan, amount }: { plan: PlanId; amount: number }) {
  const [busy, setBusy] = useState(false)

  async function pay() {
    setBusy(true)
    try {
      // A changed period end is how we know the payment landed.
      const before = await readStatus().catch((): Status => ({}))
      if (!(await loadRazorpayScript())) throw new Error('Unable to load the payment screen. Check your connection and try again.')

      const response = await fetch('/api/billing/razorpay-order', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ plan }) })
      const order = (await response.json().catch(() => ({}))) as OrderResult
      if (!response.ok || !order.keyId || !order.orderId) throw new Error([order.error ?? 'Unable to start the payment.', order.detail].filter(Boolean).join(' '))

      const Razorpay = getRazorpay()
      if (!Razorpay) throw new Error('Unable to load the payment screen.')

      await new Promise<void>((resolve, reject) => {
        const checkout = new Razorpay({
          key: order.keyId,
          order_id: order.orderId,
          amount: order.amount,
          currency: order.currency ?? 'INR',
          name: 'ClassPilotHub',
          description: order.description ?? 'Plan payment',
          theme: { color: '#5b8cff' },
          config: upiFirstConfig,
          handler: () => resolve(),
          modal: { ondismiss: () => reject(new Error('dismissed')) },
        })
        checkout.on('payment.failed', (failure) => toast.error(failure.error?.description ?? 'The payment did not go through. You can try again.'))
        checkout.open()
      })

      toast.success('Payment received. Activating your plan…')
      for (let i = 0; i < 20; i++) {
        await new Promise((resolve) => setTimeout(resolve, 2000))
        try {
          const now = await readStatus()
          if (now.kind === 'active' && now.periodEnd !== before.periodEnd) break
        } catch {
          // keep polling
        }
      }
      window.location.reload()
    } catch (error) {
      if (!(error instanceof Error && error.message === 'dismissed')) toast.error(error instanceof Error ? error.message : 'Unable to start the payment')
      setBusy(false)
    }
  }

  return (
    <Button variant="outline" className="w-full" disabled={busy} onClick={pay}>
      {busy ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <Smartphone data-icon="inline-start" />}
      Pay {formatINR(amount)} with UPI
    </Button>
  )
}
