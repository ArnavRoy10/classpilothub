import { NextResponse } from 'next/server'
import { getUserContext } from '@/lib/supabase/user-context'
import { orpZEAWYtiB6bJ16NuLbGCc6CZ6jJdKfb63 } from '@/lib/billing-gate'
import { getAdminClient } from '@/lib/supabase/admin'
import { generateBatchFees } from '@/lib/batch-fees'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

// POST /api/fees/generate -> creates this month's invoices from the batch fees now (owners and admins only).
// The daily cron does the same thing automatically; this is for "I just changed a batch fee / added students".
export async function POST() {
  try {
    const context = await getUserContext()
    if (!context) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
    if (!['owner', 'admin'].includes(context.role)) return NextResponse.json({ error: 'Only owners and admins can generate fees.' }, { status: 403 })
    const locked = await orpZEAWYtiB6bJ16NuLbGCc6CZ6jJdKfb63()
    if (locked) return locked

    const result = await generateBatchFees({ admin: getAdminClient(), organizationId: context.organization.id })
    if (result.error) return NextResponse.json({ error: result.error }, { status: 500 })
    return NextResponse.json(result)
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Unable to generate fees.' }, { status: 500 })
  }
}
