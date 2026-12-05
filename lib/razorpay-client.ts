// Browser-side helpers shared by every "Pay" button that opens Razorpay Checkout.

export type RazorpayInstance = { open: () => void; on: (event: string, handler: (response: { error?: { description?: string } }) => void) => void }
export type RazorpayConstructor = new (options: Record<string, unknown>) => RazorpayInstance

export function getRazorpay() {
  return (window as unknown as { Razorpay?: RazorpayConstructor }).Razorpay
}

export function loadRazorpayScript() {
  return new Promise<boolean>((resolve) => {
    if (getRazorpay()) return resolve(true)
    const script = document.createElement('script')
    script.src = 'https://checkout.razorpay.com/v1/checkout.js'
    script.onload = () => resolve(true)
    script.onerror = () => resolve(false)
    document.body.appendChild(script)
  })
}

// What the payer sees in Razorpay's checkout, in this order:
//   1. UPI: the installed UPI apps (Google Pay, PhonePe, Paytm, BHIM...) on a phone, "enter UPI ID", or a QR code on a computer
//   2. Bank account (net banking)
//   3. Wallets
//   4. Cards
// Each method must also be switched on in the center's Razorpay dashboard (Settings → Payment Methods).
export const upiFirstConfig = {
  display: {
    blocks: {
      upi: { name: 'Pay with UPI', instruments: [{ method: 'upi', flows: ['intent', 'collect', 'qr'] }] },
      netbanking: { name: 'Pay with bank account', instruments: [{ method: 'netbanking' }] },
      wallet: { name: 'Pay with wallet', instruments: [{ method: 'wallet' }] },
      card: { name: 'Pay with card', instruments: [{ method: 'card' }] },
    },
    sequence: ['block.upi', 'block.netbanking', 'block.wallet', 'block.card'],
    preferences: { show_default_blocks: false },
  },
}
