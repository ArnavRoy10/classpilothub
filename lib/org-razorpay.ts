import 'server-only'

import Razorpay from 'razorpay'
import { getAdminClient } from '@/lib/supabase/admin'
import { decryptSecret } from '@/lib/payment-crypto'
import { SITE_URL } from '@/lib/site-url'

type Admin = ReturnType<typeof getAdminClient>

export type OrgRazorpay = { client: Razorpay; keyId: string; webhookSecret: string }

// The address each center pastes into its own Razorpay dashboard (Webhooks), so payments are recorded here.
export function webhookUrlFor(organizationId: string) {
  return `${SITE_URL}/api/razorpay/org-webhook/${organizationId}`
}

// The Razorpay account of ONE center (the keys its owner saved in Settings → Payments), or null when not connected.
export async function getOrgRazorpay(admin: Admin, organizationId: string): Promise<OrgRazorpay | null> {
  const { data } = await admin.from('organization_razorpay').select('key_id, key_secret_enc, webhook_secret_enc').eq('organization_id', organizationId).maybeSingle()
  if (!data) return null
  try {
    const keyId = String(data.key_id)
    const keySecret = decryptSecret(String(data.key_secret_enc))
    const webhookSecret = decryptSecret(String(data.webhook_secret_enc))
    return { client: new Razorpay({ key_id: keyId, key_secret: keySecret }), keyId, webhookSecret }
  } catch (error) {
    console.error('Could not read the saved Razorpay keys:', error instanceof Error ? error.message : error)
    return null
  }
}

// Cheap check used to decide whether the student's Pay button is shown.
export async function isOrgRazorpayConnected(admin: Admin, organizationId: string) {
  const { data } = await admin.from('organization_razorpay').select('organization_id').eq('organization_id', organizationId).maybeSingle()
  return Boolean(data)
}

type FeeLinkInput = { amount: number; studentFeeId: string; organizationId: string; description: string; customerName?: string; customerPhone?: string }

export async function createOrgFeePaymentLink(client: Razorpay, input: FeeLinkInput) {
  return client.paymentLink.create({
    amount: Math.round(input.amount * 100),
    currency: 'INR',
    description: input.description,
    customer: { name: input.customerName ?? '', contact: input.customerPhone ?? '' },
    notify: { sms: Boolean(input.customerPhone), email: false },
    reminder_enable: true,
    notes: { student_fee_id: input.studentFeeId, organization_id: input.organizationId },
    callback_url: `${SITE_URL}/fees`,
    callback_method: 'get',
  })
}

type FeeQrInput = { amount: number; studentFeeId: string; organizationId: string; description: string }

export async function createOrgFeeQrCode(client: Razorpay, input: FeeQrInput) {
  return client.qrCode.create({
    type: 'upi_qr',
    name: input.description.slice(0, 40),
    usage: 'single_use',
    fixed_amount: true,
    payment_amount: Math.round(input.amount * 100),
    notes: { student_fee_id: input.studentFeeId, organization_id: input.organizationId },
  })
}
