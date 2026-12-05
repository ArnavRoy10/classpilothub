'use client'

import { useCallback, useEffect, useState } from 'react'
import { CheckCircle2, Copy, Loader2, Unplug } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'

type Status = { connected: boolean; keyId?: string; mode?: 'live' | 'test'; webhookUrl?: string; webhookSecret?: string; error?: string }

function CopyField({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid gap-2">
      <Label>{label}</Label>
      <div className="flex gap-2">
        <Input readOnly value={value} onFocus={(event) => event.currentTarget.select()} />
        <Button type="button" variant="outline" size="icon" aria-label={`Copy ${label}`} onClick={() => { void navigator.clipboard.writeText(value).then(() => toast.success('Copied')) }}><Copy /></Button>
      </div>
    </div>
  )
}

export function PaymentSettings({ canManage }: { canManage: boolean }) {
  const [status, setStatus] = useState<Status | null>(null)
  const [keyId, setKeyId] = useState('')
  const [keySecret, setKeySecret] = useState('')
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    if (!canManage) return
    const response = await fetch('/api/settings/razorpay', { cache: 'no-store' })
    const data = (await response.json().catch(() => ({}))) as Status
    if (!response.ok) { toast.error(data.error ?? 'Unable to load payment settings'); return }
    setStatus(data)
  }, [canManage])

  useEffect(() => { void load() }, [load])

  async function save(event: React.FormEvent) {
    event.preventDefault()
    setSaving(true)
    const response = await fetch('/api/settings/razorpay', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ keyId, keySecret }) })
    const data = (await response.json().catch(() => ({}))) as Status
    setSaving(false)
    if (!response.ok) { toast.error(data.error ?? 'Unable to save the keys'); return }
    setStatus(data)
    setKeyId('')
    setKeySecret('')
    toast.success('Razorpay connected. Now add the webhook shown below.')
  }

  async function disconnect() {
    if (!window.confirm('Disconnect Razorpay? Students will not be able to pay online until you connect again.')) return
    const response = await fetch('/api/settings/razorpay', { method: 'DELETE' })
    if (!response.ok) { toast.error('Unable to disconnect'); return }
    toast.success('Razorpay disconnected')
    await load()
  }

  if (!canManage) {
    return <Card><CardContent className="py-6 text-sm text-muted-foreground">Only the owner can change how this center receives payments.</CardContent></Card>
  }
  if (!status) return <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="animate-spin" />Loading…</div>

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle>Receive fee payments</CardTitle>
              <CardDescription>Connect your own Razorpay account. Students pay with their UPI app, UPI ID, bank account (net banking), wallet or card, and the money goes to the bank account linked to your Razorpay.</CardDescription>
            </div>
            {status.connected && <Badge className="gap-1"><CheckCircle2 className="size-3.5" />Connected · {status.mode === 'live' ? 'Live' : 'Test'}</Badge>}
          </div>
        </CardHeader>
        <CardContent className="grid gap-4">
          {status.connected && <p className="text-sm text-muted-foreground">Key ID: <span className="font-mono">{status.keyId}</span></p>}
          <form onSubmit={save} className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-2"><Label htmlFor="rzp-key-id">Key ID</Label><Input id="rzp-key-id" autoComplete="off" placeholder="rzp_live_xxxxxxxxxxxx" value={keyId} onChange={(event) => setKeyId(event.target.value)} required /></div>
            <div className="grid gap-2"><Label htmlFor="rzp-key-secret">Key Secret</Label><Input id="rzp-key-secret" type="password" autoComplete="off" placeholder="Paste the Key Secret" value={keySecret} onChange={(event) => setKeySecret(event.target.value)} required /></div>
            <div className="flex flex-wrap gap-2 sm:col-span-2">
              <Button type="submit" disabled={saving}>{saving && <Loader2 className="animate-spin" data-icon="inline-start" />}{status.connected ? 'Replace keys' : 'Connect Razorpay'}</Button>
              {status.connected && <Button type="button" variant="outline" onClick={disconnect}><Unplug data-icon="inline-start" />Disconnect</Button>}
            </div>
          </form>
          <p className="text-xs text-muted-foreground">In Razorpay: Account &amp; Settings → API Keys → Generate Key. The Key Secret is stored encrypted and is never shown again.</p>
        </CardContent>
      </Card>

      {status.connected && status.webhookUrl && status.webhookSecret && (
        <Card>
          <CardHeader>
            <CardTitle>Last step: add the webhook</CardTitle>
            <CardDescription>This tells ClassPilotHub when a payment arrives, so the fee is marked paid automatically.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
              <li>In Razorpay open Account &amp; Settings → Webhooks → Add New Webhook.</li>
              <li>Paste the Webhook URL and the Secret below.</li>
              <li>Tick the events <span className="font-medium text-foreground">payment.captured</span> and <span className="font-medium text-foreground">payment_link.paid</span>, then save.</li>
              <li>In Razorpay → Payment Methods, make sure UPI, Net Banking and Wallets are turned on.</li>
            </ol>
            <CopyField label="Webhook URL" value={status.webhookUrl} />
            <CopyField label="Webhook secret" value={status.webhookSecret} />
          </CardContent>
        </Card>
      )}
    </div>
  )
}
