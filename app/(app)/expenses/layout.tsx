import { requireSection } from '@/lib/require-section'

export default async function ExpensesLayout({ children }: { children: React.ReactNode }) {
  await requireSection('expenses')
  return <>{children}</>
}
