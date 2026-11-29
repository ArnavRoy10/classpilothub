import { createClient } from '@/lib/supabase/server'
import { PortalHeader, EmptyState, StatusPill, formatDate } from '@/components/portal/portal-shell'

type Material = {
  id: string
  title: string
  description: string | null
  subject: string | null
  kind: 'file' | 'link' | 'video'
  url: string | null
  file_path: string | null
  file_name: string | null
  created_at: string
}

const kindText = { file: 'Open file', link: 'Open link', video: 'Watch video' } as const

export default async function PortalMaterialsPage() {
  const supabase = await createClient()
  const { data } = await supabase
    .from('study_materials')
    .select('id, title, description, subject, kind, url, file_path, file_name, created_at')
    .order('created_at', { ascending: false })
  const items = (data ?? []) as Material[]

  // Uploaded files are private: each gets a link that works for one hour.
  const paths = items.filter((item) => item.kind === 'file' && item.file_path).map((item) => item.file_path as string)
  const signed = paths.length ? (await supabase.storage.from('study-materials').createSignedUrls(paths, 3600)).data ?? [] : []
  const urlByPath = new Map(signed.map((entry) => [entry.path ?? '', entry.signedUrl]))

  return (
    <>
      <PortalHeader title="Study materials" description="Notes, PDFs and videos shared by your teachers." />
      {items.length ? (
        <div className="grid gap-4 md:grid-cols-2">
          {items.map((item) => {
            const href = item.kind === 'file' ? urlByPath.get(item.file_path ?? '') : item.url
            return (
              <article key={item.id} className="rounded-xl border border-border bg-card p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="font-display text-lg font-semibold">{item.title}</h2>
                    <p className="mt-1 text-xs text-muted-foreground">{formatDate(item.created_at)}{item.file_name ? ` · ${item.file_name}` : ''}</p>
                  </div>
                  {item.subject && <StatusPill>{item.subject}</StatusPill>}
                </div>
                {item.description && <p className="mt-3 text-sm leading-6 text-muted-foreground">{item.description}</p>}
                {href ? (
                  <a href={href} target="_blank" rel="noopener noreferrer" className="mt-4 inline-flex h-9 items-center rounded-full bg-primary px-4 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90">
                    {kindText[item.kind]}
                  </a>
                ) : (
                  <p className="mt-4 text-xs text-muted-foreground">This file is not available right now.</p>
                )}
              </article>
            )
          })}
        </div>
      ) : (
        <EmptyState text="Nothing has been shared yet. Check back after your next class." />
      )}
    </>
  )
}
