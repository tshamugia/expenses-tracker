/**
 * Scheduled jobs, one function each. Server-only.
 *
 * Each job decides for itself whether there is work to do, so the cron
 * endpoint can be called as often as hourly and a missed call is caught up on
 * the next one:
 *  - every call: the job is idempotent by its data (income accrual creates each
 *    month's entry once; auto-close only touches still-open elapsed months)
 *  - daily: runs once per day (ledger), so reminders are not sent twice
 *  - monthly: runs once per month (ledger) on the first call of the month, which
 *    is the 1st when the scheduler runs, or the next call after a missed 1st
 *
 * Monthly jobs work from today's data, so only the current month is caught up:
 * an older missed month has nothing left to do (its plan was replaced by the
 * current one, and auto-close handles elapsed months).
 */

import { accrueStableIncomeForAllUsers } from '@/lib/services/income-accrual'
import {
  sendUpcomingDebtNotifications,
  sendUpcomingPaymentNotifications,
} from '@/lib/services/notification-service'
import { recalcAllReserveTargets } from '@/lib/services/reserve-target-service'
import { ensureRecurringPaymentsForAllUsers } from '@/lib/services/recurring-payments'
import {
  autoCloseElapsedMonths,
  generateMonthlyPlansForAllUsers,
  sendMonthCloseReminders,
} from '@/lib/services/plan-cron'
import { dayPeriod, monthPeriod, runOncePerPeriod } from './ledger'

export type CronSchedule = 'every-call' | 'daily' | 'monthly'

/** What a job body reports. ok:false means it failed without throwing. */
interface JobOutcome {
  count: number
  errors: string[]
  ok: boolean
}

interface CronJobDefinition {
  schedule: CronSchedule
  run: (now: Date) => Promise<JobOutcome>
}

const countOnly = (count: number): JobOutcome => ({ count, errors: [], ok: true })

/**
 * The jobs in the order the combined endpoint runs them: accrual first (so the
 * day's income exists), then reminders, then closing elapsed months before the
 * new month's plan is generated. Recurring bills get their due payments
 * before the payment reminders run.
 */
export const CRON_JOBS = {
  'income-accrual': {
    schedule: 'every-call',
    run: async (now) => countOnly(await accrueStableIncomeForAllUsers(now)),
  },
  // Gives recurring bills their due/next Payment even when the previous one
  // was never marked paid, so the payment reminders below see them.
  // Idempotent by its data (only adds payments after the latest one).
  'recurring-payments': {
    schedule: 'every-call',
    run: async (now) => countOnly(await ensureRecurringPaymentsForAllUsers(now)),
  },
  'payment-reminders': {
    schedule: 'daily',
    run: async () => {
      const r = await sendUpcomingPaymentNotifications()
      return { count: r.sentCount, errors: r.errors, ok: r.success }
    },
  },
  'debt-reminders': {
    schedule: 'daily',
    run: async () => {
      const r = await sendUpcomingDebtNotifications()
      return { count: r.sentCount, errors: r.errors, ok: r.success }
    },
  },
  'month-auto-close': {
    schedule: 'every-call',
    run: async (now) => countOnly(await autoCloseElapsedMonths(now)),
  },
  'reserve-recalc': {
    schedule: 'monthly',
    run: async (now) => countOnly(await recalcAllReserveTargets(now)),
  },
  'plan-generation': {
    schedule: 'monthly',
    run: async (now) => countOnly(await generateMonthlyPlansForAllUsers(now)),
  },
  'month-close-reminders': {
    schedule: 'daily',
    run: async (now) => countOnly(await sendMonthCloseReminders(now)),
  },
} satisfies Record<string, CronJobDefinition>

export type CronJobName = keyof typeof CRON_JOBS

export const CRON_JOB_NAMES = Object.keys(CRON_JOBS) as CronJobName[]

export function isCronJobName(value: string): value is CronJobName {
  return Object.prototype.hasOwnProperty.call(CRON_JOBS, value)
}

export interface CronJobResult {
  job: CronJobName
  schedule: CronSchedule
  /** ok: ran; skipped: already ran for this period; failed: threw or reported failure */
  status: 'ok' | 'skipped' | 'failed'
  /** Ledger period for daily/monthly jobs */
  period?: string
  count: number
  errors: string[]
  durationMs: number
}

function periodFor(schedule: CronSchedule, now: Date): string | undefined {
  if (schedule === 'daily') return dayPeriod(now)
  if (schedule === 'monthly') return monthPeriod(now)
  return undefined
}

/** Run one job. Never throws: a failure is reported in the result. */
export async function runCronJob(job: CronJobName, now: Date = new Date()): Promise<CronJobResult> {
  const { schedule, run } = CRON_JOBS[job] as CronJobDefinition
  const period = periodFor(schedule, now)
  const started = Date.now()
  const result = (
    status: CronJobResult['status'],
    count = 0,
    errors: string[] = []
  ): CronJobResult => ({
    job,
    schedule,
    status,
    ...(period && { period }),
    count,
    errors,
    durationMs: Date.now() - started,
  })

  try {
    if (!period) {
      const outcome = await run(now)
      return result(outcome.ok ? 'ok' : 'failed', outcome.count, outcome.errors)
    }
    const res = await runOncePerPeriod(job, period, now, () => run(now), {
      countOf: (o) => o.count,
      failed: (o) => !o.ok,
    })
    if (!res.ran) return result('skipped')
    return result(res.value.ok ? 'ok' : 'failed', res.value.count, res.value.errors)
  } catch (error) {
    console.error(`Cron job ${job} failed:`, error)
    return result('failed', 0, [error instanceof Error ? error.message : 'Unknown error'])
  }
}

/** Run every job in order; one job's failure does not stop the others. */
export async function runAllCronJobs(now: Date = new Date()): Promise<CronJobResult[]> {
  const results: CronJobResult[] = []
  for (const job of CRON_JOB_NAMES) {
    results.push(await runCronJob(job, now))
  }
  return results
}
