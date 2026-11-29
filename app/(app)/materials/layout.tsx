import { requireSection } from '@/lib/require-section'

export default async function MaterialsLayout({ children }: { children: React.ReactNode }) {
  await requireSection('materials')
  return <>{children}</>
}
