import { getUserContext } from '@/lib/supabase/user-context'
import { getAdminClient } from '@/lib/supabase/admin'
import { getOrganizationBillingState } from '@/lib/billing-gate'
import { generateBatchFees } from '@/lib/batch-fees'

export const dynamic = 'force-dynamic'

// Opening the Fees screen first creates this month's invoices (safe to repeat: nobody gets two for one month).
export default async function FeesLayout({ children }: { children: React.ReactNode }) {
  try {
    const context = await getUserContext()
    if (context && ['owner', 'admin'].includes(context.role)) {
      const billing = await getOrganizationBillingState(context.organization.id, context.organization.plan)
      if (billing.kind !== 'suspended') await generateBatchFees({ admin: getAdminClient(), organizationId: context.organization.id })
    }
  } catch (error) {
    console.error('Automatic fee generation failed:', error)
  }
  return <>{children}</>
}
