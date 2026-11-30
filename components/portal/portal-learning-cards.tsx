import Link from 'next/link'
import { ArrowRight, BookOpen, ClipboardCheck } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'

type PortalLearningCardsProps = {
  permissions: Record<string, boolean>
}

const learningLinks = [
  {
    key: 'quizzes',
    href: '/portal/quizzes',
    title: 'Online quizzes',
    description: 'Practice what you have learned and review your attempts.',
    icon: ClipboardCheck,
  },
  {
    key: 'materials',
    href: '/portal/materials',
    title: 'Study materials',
    description: 'Open notes, learning resources and shared materials.',
    icon: BookOpen,
  },
]

export function PortalLearningCards({ permissions }: PortalLearningCardsProps) {
  const visibleLinks = learningLinks.filter(({ key }) => permissions[key] !== false)

  if (visibleLinks.length === 0) return null

  return (
    <section aria-label="Learning resources" className="grid gap-4 sm:grid-cols-2">
      {visibleLinks.map(({ key, href, title, description, icon: Icon }) => (
        <Link key={key} href={href} className="group block rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2">
          <Card className="h-full transition-colors group-hover:border-primary/40">
            <CardHeader className="flex flex-row items-start justify-between gap-3">
              <div className="space-y-1">
                <CardTitle className="text-base">{title}</CardTitle>
                <CardDescription>{description}</CardDescription>
              </div>
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
                <Icon className="size-5" aria-hidden="true" />
              </span>
            </CardHeader>
            <CardContent>
              <span className="inline-flex items-center gap-1.5 text-sm font-medium text-primary">
                Open {title.toLowerCase()}
                <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
              </span>
            </CardContent>
          </Card>
        </Link>
      ))}
    </section>
  )
}
