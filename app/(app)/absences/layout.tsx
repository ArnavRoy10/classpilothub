import { requireSection } from '@/lib/require-section'

export default async function AbsencesLayout({ children }: { children: React.ReactNode }) {
  await requireSection('absences')
  return <>{children}</>
}
