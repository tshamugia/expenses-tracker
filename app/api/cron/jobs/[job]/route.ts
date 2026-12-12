import { NextRequest, NextResponse } from 'next/server'
import { isAuthorizedCronRequest } from '@/lib/services/cron/auth'
import { CRON_JOB_NAMES, isCronJobName, runCronJob } from '@/lib/services/cron/jobs'

/**
 * Run a single scheduled job: /api/cron/jobs/<job>, e.g.
 * /api/cron/jobs/plan-generation. Same auth and once-per-period rules as the
 * combined /api/cron/send-notifications endpoint (see docs/cron.md).
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ job: string }> }
) {
  if (!isAuthorizedCronRequest(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { job } = await params
  if (!isCronJobName(job)) {
    return NextResponse.json(
      { error: 'Unknown job', jobs: CRON_JOB_NAMES },
      { status: 404 }
    )
  }

  const result = await runCronJob(job, new Date())
  return NextResponse.json(
    { success: result.status !== 'failed', ...result, timestamp: new Date().toISOString() },
    { status: result.status === 'failed' ? 500 : 200 }
  )
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ job: string }> }
) {
  return GET(request, context)
}
