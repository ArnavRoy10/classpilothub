'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Loader2, Smartphone } from 'lucide-react'
import { toast } from 'sonner'

type RazorpayInstance = { open: () => void; on: (event: string, handler: (response: { error?: { description?: string } }) => void) => void }
type RazorpayConstructor = new (options: Record<string, unknown>) => RazorpayInstance
type OrderResult = {
  keyId?: string
  orderId?: string
  amount?: number
  currency?: string
  name?: string
  description?: string
  prefill?: { name?: string; email?: string }
  error?: string
}

function getRazorpay() {
  return (window as unknown as { Razorpay?: RazorpayConstructor }).Razorpay
}

function loadRazorpayScript() {
  return new Promise<boolean>((resolve) => {
    if (getRazorpay()) return resolve(true)
    const script = document.createElement('script')
    script.src = 'https://checkout.razorpay.com/v1/checkout.js'
    script.onload = () => resolve(true)
    script.onerror = () => resolve(false)
    document.body.appendChild(script)
  })
}

// Opens Razorpay's checkout. On a phone it lists the UPI apps that are installed (Google Pay, PhonePe, Paytm, BHIM...).
// The person picks one, the phone asks to open it, and the payment is approved inside that app.
export function PayFeeButton({ feeId, amountText }: { feeId: string; amountText: string }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)

  async function pay() {
    setBusy(true)
    try {
      if (!(await loadRazorpayScript())) throw new Error('Unable to load the payment screen. Check your connection and try again.')
      const response = await fetch('/api/portal/fees/order', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ studentFeeId: feeId }) })
      const order = (await response.json().catch(() => ({}))) as OrderResult
      if (!response.ok || !order.keyId || !order.orderId) throw new Error(order.error ?? 'Unable to start the payment.')

      const Razorpay = getRazorpay()
      if (!Razorpay) throw new Error('Unable to load the payment screen.')

      await new Promise<void>((resolve, reject) => {
        const checkout = new Razorpay({
          key: order.keyId,
          order_id: order.orderId,
          amount: order.amount,
          currency: order.currency ?? 'INR',
          name: order.name ?? 'ClassPilotHub',
          description: order.description ?? 'Fee payment',
          prefill: order.prefill ?? {},
          theme: { color: '#5b8cff' },
          handler: () => resolve(),
          modal: { ondismiss: () => reject(new Error('dismissed')) },
        })
        checkout.on('payment.failed', (failure) => toast.error(failure.error?.description ?? 'The payment did not go through. You can try again.'))
        checkout.open()
      })

      toast.success('Payment received. Updating your fee…')
      // The bank confirms to us in the background, which can take a few seconds.
      for (const wait of [3000, 5000, 8000]) {
        await new Promise((resolve) => setTimeout(resolve, wait))
        router.refresh()
      }
    } catch (error) {
      if (!(error instanceof Error && error.message === 'dismissed')) toast.error(error instanceof Error ? error.message : 'Unable to start the payment')
    } finally {
      setBusy(false)
    }
  }

  return (
    <button
      type="button"
      onClick={pay}
      disabled={busy}
      className="inline-flex h-9 items-center gap-2 rounded-full bg-primary px-4 text-sm font-medium whitespace-nowrap text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-60"
    >
      {busy ? <Loader2 className="size-4 animate-spin" /> : <Smartphone className="size-4" />}
      Pay {amountText}
    </button>
  )
}
