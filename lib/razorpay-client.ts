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

// Puts UPI first in Razorpay's checkout:
//   - on a phone: the installed UPI apps (Google Pay, PhonePe, Paytm, BHIM...), the person picks one and approves inside it
//   - "enter UPI ID": a request is sent to their UPI app to approve
//   - on a computer: a QR code to scan
// Cards and netbanking stay available below. To show UPI only, change show_default_blocks to false.
export const upiFirstConfig = {
  display: {
    blocks: {
      upi: {
        name: 'Pay with UPI',
        instruments: [{ method: 'upi', flows: ['intent', 'collect', 'qr'] }],
      },
    },
    sequence: ['block.upi'],
    preferences: { show_default_blocks: true },
  },
}
