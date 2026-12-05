import { NextResponse } from 'next/server'
import Razorpay from 'razorpay'
import crypto from 'node:crypto'
import { getUserContext } from '@/lib/supabase/user-context'
import { getAdminClient } from '@/lib/supabase/admin'
import { encryptSecret } from '@/lib/payment-crypto'
import { getOrgRazorpay, webhookUrlFor } from '@/lib/org-razorpay'

export const dynamic = 'force-dynamic'

const modeOf = (keyId: string) => (keyId.startsWith('rzp_live_') ? ('live' as const) : ('test' as const))

async function ownerOnly() {
  const context = await getUserContext()
  if (!context) return { error: NextResponse.json({ error: 'Please sign in again.' }, { status: 401 }) }
  if (context.role !== 'owner') return { error: NextResponse.json({ error: 'Only the owner can change payment settings.' }, { status: 403 }) }
  return { context }
}

// GET -> is this center connected? (The Key Secret is never sent back.)
export async function GET() {
  const auth = await ownerOnly()
  if ('error' in auth) return auth.error
  const organizationId = auth.context.organization.id
  const org = await getOrgRazorpay(getAdminClient(), organizationId)
  if (!org) return NextResponse.json({ connected: false, webhookUrl: webhookUrlFor(organizationId) })
  return NextResponse.json({ connected: true, keyId: org.keyId, mode: modeOf(org.keyId), webhookUrl: webhookUrlFor(organizationId), webhookSecret: org.webhookSecret })
}

// POST { keyId, keySecret } -> checks the keys with Razorpay, then saves them encrypted.
export async function POST(request: Request) {
  const auth = await ownerOnly()
  if ('error' in auth) return auth.error
  const organizationId = auth.context.organization.id

  const body = (await request.json().catch(() => null)) as { keyId?: string; keySecret?: string } | null
  const keyId = String(body?.keyId ?? '').trim()
  const keySecret = String(body?.keySecret ?? '').trim()
  if (!/^rzp_(live|test)_[A-Za-z0-9]{6,}$/.test(keyId)) return NextResponse.json({ error: 'The Key ID should look like rzp_live_xxxxxxxx or rzp_test_xxxxxxxx.' }, { status: 400 })
  if (keySecret.length < 10) return NextResponse.json({ error: 'Enter the Key Secret.' }, { status: 400 })

  // Make sure the keys really work before saving them.
  try {
    await new Razorpay({ key_id: keyId, key_secret: keySecret }).payments.all({ count: 1 })
  } catch (error) {
    const description = (error as { error?: { description?: string } })?.error?.description
    return NextResponse.json({ error: `Razorpay did not accept these keys${description ? `: ${description}` : '. Check the Key ID and Key Secret.'}` }, { status: 400 })
  }

  const admin = getAdminClient()
  const existing = await getOrgRazorpay(admin, organizationId)
  const webhookSecret = existing?.webhookSecret ?? crypto.randomBytes(24).toString('hex')

  let keySecretEnc: string
  let webhookSecretEnc: string
  try {
    keySecretEnc = encryptSecret(keySecret)
    webhookSecretEnc = encryptSecret(webhookSecret)
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Unable to protect the keys.' }, { status: 500 })
  }

  const { error } = await admin.from('organization_razorpay').upsert(
    { organization_id: organizationId, key_id: keyId, key_secret_enc: keySecretEnc, webhook_secret_enc: webhookSecretEnc, updated_at: new Date().toISOString() },
    { onConflict: 'organization_id' },
  )
  if (error) return NextResponse.json({ error: /organization_razorpay/i.test(error.message) ? 'Run docs/organization-razorpay.sql in Supabase first.' : error.message }, { status: 500 })

  return NextResponse.json({ connected: true, keyId, mode: modeOf(keyId), webhookUrl: webhookUrlFor(organizationId), webhookSecret })
}

// DELETE -> disconnect. Students can no longer pay online until new keys are saved.
export async function DELETE() {
  const auth = await ownerOnly()
  if ('error' in auth) return auth.error
  const { error } = await getAdminClient().from('organization_razorpay').delete().eq('organization_id', auth.context.organization.id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ connected: false })
}
