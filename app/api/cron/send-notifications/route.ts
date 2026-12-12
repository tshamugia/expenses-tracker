import { NextRequest, NextResponse } from 'next/server'
import { isAuthorizedCronRequest } from '@/lib/services/cron/auth'
import { runAllCronJobs } from '@/lib/services/cron/jobs'
import { summarizeCronRun } from '@/lib/services/cron/summary'

/**
 * Combined cron endpoint: runs every scheduled job (income accrual, payment and
 * debt reminders, month auto-close, reserve recompute, monthly plan generation,
 * month-close reminders). Each job lives in lib/services/cron/jobs.ts and
 * decides for itself whether it has work, so calling this hourly is safe and a
 * missed call is caught up on the next one. Single jobs can be run with
 * /api/cron/jobs/<job>.
 *
 * Auth: `Authorization: Bearer <CRON_SECRET>` (production only).
 * Scheduler setup (what calls this in production): docs/cron.md.
 *
 * Responds 200 when every job ran or was already done for its period, 500 when
 * any job failed (details in the body); the other jobs still run.
 */
export async function GET(request: NextRequest) {
  if (!isAuthorizedCronRequest(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const startTime = Date.now()
  const results = await runAllCronJobs(new Date())
  const body = summarizeCronRun(results, Date.now() - startTime)

  for (const r of results) {
    console.log(`cron ${r.job}: ${r.status}${r.period ? ` (${r.period})` : ''}, count ${r.count}`)
    r.errors.forEach((error) => console.error(`  - ${error}`))
  }

  return NextResponse.json(body, { status: body.success ? 200 : 500 })
}

/**
 * Allow POST requests as well for manual triggers
 */
export async function POST(request: NextRequest) {
  return GET(request)
}
