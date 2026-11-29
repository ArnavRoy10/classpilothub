import { requireSection } from '@/lib/require-section'

export default async function QuizzesLayout({ children }: { children: React.ReactNode }) {
  await requireSection('quizzes')
  return <>{children}</>
}
