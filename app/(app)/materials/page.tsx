'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { ExternalLink, FileText, Link2, Loader2, Plus, Save, Trash2, Video, X } from 'lucide-react'
import { toast } from 'sonner'
import { PageHeader } from '@/components/app/page-header'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { createClient } from '@/lib/supabase/client'

type Batch = { id: string; name: string }
type Kind = 'file' | 'link' | 'video'
type Material = {
  id: string
  title: string
  description: string | null
  subject: string | null
  kind: Kind
  url: string | null
  file_path: string | null
  file_name: string | null
  batch_id: string | null
  created_at: string
}
type FormState = { title: string; description: string; subject: string; batch_id: string; kind: Kind; url: string }

const BUCKET = 'study-materials'
const MAX_BYTES = 20 * 1024 * 1024
const selectClass = 'h-9 rounded-md border border-input bg-background px-3 text-sm'
const kindLabels: Record<Kind, string> = { file: 'File (PDF, notes, images)', link: 'Web link', video: 'Video link' }
const emptyForm: FormState = { title: '', description: '', subject: '', batch_id: '', kind: 'file', url: '' }

export default function MaterialsPage() {
  const supabase = useMemo(() => createClient(), [])
  const [materials, setMaterials] = useState<Material[]>([])
  const [batches, setBatches] = useState<Batch[]>([])
  const [form, setForm] = useState<FormState>(emptyForm)
  const [file, setFile] = useState<File | null>(null)
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    const [materialResult, batchResult] = await Promise.all([
      supabase.from('study_materials').select('id, title, description, subject, kind, url, file_path, file_name, batch_id, created_at').order('created_at', { ascending: false }),
      supabase.from('batches').select('id, name').order('name'),
    ])
    if (materialResult.error) toast.error(`Unable to load materials: ${materialResult.error.message}`)
    setMaterials((materialResult.data ?? []) as Material[])
    setBatches((batchResult.data ?? []) as Batch[])
    setLoading(false)
  }, [supabase])

  useEffect(() => { void load() }, [load])

  const batchNames = useMemo(() => new Map(batches.map((batch) => [batch.id, batch.name])), [batches])

  function startCreate() { setForm(emptyForm); setFile(null); setOpen(true) }

  async function save(event: React.FormEvent) {
    event.preventDefault()
    const title = form.title.trim()
    if (title.length < 2) { toast.error('Enter a title'); return }
    if (form.kind === 'file') {
      if (!file) { toast.error('Choose a file to upload'); return }
      if (file.size > MAX_BYTES) { toast.error('The file is larger than 20 MB'); return }
    } else if (!/^https?:\/\//i.test(form.url.trim())) {
      toast.error('Enter a link that starts with http:// or https://')
      return
    }

    setSaving(true)
    const organization = await supabase.rpc('current_user_organization_id')
    if (organization.error || !organization.data) { toast.error('Unable to identify your organization'); setSaving(false); return }

    let filePath: string | null = null
    if (form.kind === 'file' && file) {
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_')
      filePath = `${organization.data}/${crypto.randomUUID()}-${safeName}`
      const upload = await supabase.storage.from(BUCKET).upload(filePath, file, { contentType: file.type || undefined })
      if (upload.error) { toast.error(`Upload failed: ${upload.error.message}`); setSaving(false); return }
    }

    const { error } = await supabase.from('study_materials').insert({
      organization_id: organization.data,
      title,
      description: form.description.trim() || null,
      subject: form.subject.trim() || null,
      kind: form.kind,
      url: form.kind === 'file' ? null : form.url.trim(),
      file_path: filePath,
      file_name: form.kind === 'file' ? file?.name ?? null : null,
      batch_id: form.batch_id || null,
    })
    if (error) {
      // Do not leave an orphan file behind.
      if (filePath) await supabase.storage.from(BUCKET).remove([filePath])
      toast.error(`Unable to save: ${error.message}`)
    } else {
      toast.success('Material shared')
      setOpen(false)
      await load()
    }
    setSaving(false)
  }

  async function openMaterial(material: Material) {
    if (material.kind !== 'file') {
      if (material.url) window.open(material.url, '_blank', 'noopener,noreferrer')
      return
    }
    if (!material.file_path) return
    // Open the tab first so the browser does not block it, then point it at the file.
    const tab = window.open('about:blank', '_blank')
    const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(material.file_path, 300)
    if (error || !data) { tab?.close(); toast.error('Unable to open this file'); return }
    if (tab) tab.location.href = data.signedUrl
    else window.location.href = data.signedUrl
  }

  async function remove(material: Material) {
    if (!window.confirm(`Delete "${material.title}"?`)) return
    const { error } = await supabase.from('study_materials').delete().eq('id', material.id)
    if (error) { toast.error('Unable to delete material'); return }
    if (material.file_path) await supabase.storage.from(BUCKET).remove([material.file_path])
    toast.success('Material deleted')
    await load()
  }

  const iconFor = (kind: Kind) => (kind === 'file' ? <FileText className="size-4" /> : kind === 'video' ? <Video className="size-4" /> : <Link2 className="size-4" />)

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Study materials"
        description="Share notes, PDFs, links and class videos with your students."
        actions={<Button onClick={startCreate}><Plus data-icon="inline-start" />Add material</Button>}
      />

      {open && (
        <Card>
          <CardHeader>
            <CardTitle>Share something new</CardTitle>
            <CardDescription>Students see it in their portal. Choose a batch to share it with only that batch.</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={save} className="grid gap-4 sm:grid-cols-2">
              <div className="grid gap-2 sm:col-span-2"><Label htmlFor="material-title">Title</Label><Input id="material-title" required value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} /></div>
              <div className="grid gap-2"><Label htmlFor="material-subject">Subject (optional)</Label><Input id="material-subject" value={form.subject} onChange={(event) => setForm({ ...form, subject: event.target.value })} /></div>
              <div className="grid gap-2"><Label htmlFor="material-batch">Share with</Label><select id="material-batch" className={selectClass} value={form.batch_id} onChange={(event) => setForm({ ...form, batch_id: event.target.value })}><option value="">All students</option>{batches.map((batch) => <option key={batch.id} value={batch.id}>{batch.name}</option>)}</select></div>
              <div className="grid gap-2"><Label htmlFor="material-kind">Type</Label><select id="material-kind" className={selectClass} value={form.kind} onChange={(event) => setForm({ ...form, kind: event.target.value as Kind })}>{(Object.keys(kindLabels) as Kind[]).map((kind) => <option key={kind} value={kind}>{kindLabels[kind]}</option>)}</select></div>
              {form.kind === 'file' ? (
                <div className="grid gap-2"><Label htmlFor="material-file">File (up to 20 MB)</Label><Input id="material-file" type="file" accept=".pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.txt,.png,.jpg,.jpeg" onChange={(event) => setFile(event.target.files?.[0] ?? null)} /></div>
              ) : (
                <div className="grid gap-2"><Label htmlFor="material-url">{form.kind === 'video' ? 'Video link (YouTube, Google Drive…)' : 'Link'}</Label><Input id="material-url" type="url" placeholder="https://" value={form.url} onChange={(event) => setForm({ ...form, url: event.target.value })} /></div>
              )}
              <div className="grid gap-2 sm:col-span-2"><Label htmlFor="material-description">Description (optional)</Label><Textarea id="material-description" rows={2} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} /></div>
              <div className="flex gap-2 sm:col-span-2">
                <Button type="submit" disabled={saving}>{saving ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <Save data-icon="inline-start" />}{saving ? 'Sharing…' : 'Share'}</Button>
                <Button type="button" variant="outline" onClick={() => setOpen(false)}><X data-icon="inline-start" />Cancel</Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {loading ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="animate-spin" />Loading materials…</div>
      ) : materials.length === 0 ? (
        <Card><CardContent className="py-10 text-center text-sm text-muted-foreground">Nothing shared yet. Add notes, a PDF or a video link for your students.</CardContent></Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {materials.map((material) => (
            <Card key={material.id}>
              <CardHeader className="flex flex-row items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">{iconFor(material.kind)}</div>
                  <div>
                    <CardTitle className="text-base">{material.title}</CardTitle>
                    <p className="mt-1 text-xs text-muted-foreground">{new Date(material.created_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}{material.file_name ? ` · ${material.file_name}` : ''}</p>
                  </div>
                </div>
                <div className="flex shrink-0 gap-1">
                  <Button size="icon" variant="ghost" aria-label={`Open ${material.title}`} onClick={() => openMaterial(material)}><ExternalLink /></Button>
                  <Button size="icon" variant="ghost" aria-label={`Delete ${material.title}`} onClick={() => remove(material)}><Trash2 /></Button>
                </div>
              </CardHeader>
              <CardContent>
                {material.description && <p className="mb-3 text-sm leading-relaxed text-muted-foreground">{material.description}</p>}
                <div className="flex flex-wrap gap-2">
                  <Badge variant="secondary">{material.batch_id ? batchNames.get(material.batch_id) ?? 'Selected batch' : 'All students'}</Badge>
                  {material.subject && <Badge variant="outline">{material.subject}</Badge>}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  )
}
