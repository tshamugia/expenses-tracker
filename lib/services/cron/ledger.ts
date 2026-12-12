/**
 * Run ledger for scheduled jobs (CronJobRun). Server-only.
 *
 * A job that must run once per period (a day or a month) first claims the
 * period by inserting its (job, period) row; the unique key makes a second or
 * concurrent call a no-op. A run that throws releases its claim, so the next
 * call retries it. A claim left unfinished by a crashed run is taken over once
 * it is older than STALE_CLAIM_MS.
 */

import prisma from '@/lib/db/prisma'
import { toMonthKey } from '@/lib/services/plan-input'

/** How long an unfinished claim blocks other runs before it counts as crashed. */
export const STALE_CLAIM_MS = 60 * 60 * 1000

/** "YYYY-MM" in server time (same basis as the monthly plan's month key). */
export function monthPeriod(now: Date): string {
  return toMonthKey(now)
}

/** "YYYY-MM-DD" in server time. */
export function dayPeriod(now: Date): string {
  return `${toMonthKey(now)}-${String(now.getDate()).padStart(2, '0')}`
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === 'P2002'
  )
}

/** Claim (job, period). True when this caller may run the job for that period. */
export async function claimPeriod(job: string, period: string, now: Date): Promise<boolean> {
  try {
    await prisma.cronJobRun.create({ data: { job, period, startedAt: now } })
    return true
  } catch (error) {
    if (!isUniqueViolation(error)) throw error
    // Already claimed: done, running, or left behind by a crashed run.
    const { count } = await prisma.cronJobRun.updateMany({
      where: {
        job,
        period,
        finishedAt: null,
        startedAt: { lt: new Date(now.getTime() - STALE_CLAIM_MS) },
      },
      data: { startedAt: now },
    })
    return count === 1
  }
}

export type PeriodRun<T> = { ran: false } | { ran: true; value: T }

/**
 * Run `fn` unless (job, period) was already run. Marks the period done with
 * `countOf(value)` on success; releases the claim and rethrows on failure.
 * `fn` may also report a failure without throwing by having `failed(value)`
 * return true: the claim is released so the next call retries.
 */
export async function runOncePerPeriod<T>(
  job: string,
  period: string,
  now: Date,
  fn: () => Promise<T>,
  options: { countOf: (value: T) => number; failed?: (value: T) => boolean }
): Promise<PeriodRun<T>> {
  if (!(await claimPeriod(job, period, now))) return { ran: false }

  let value: T
  try {
    value = await fn()
  } catch (error) {
    await releasePeriod(job, period)
    throw error
  }

  if (options.failed?.(value)) {
    await releasePeriod(job, period)
  } else {
    await prisma.cronJobRun.update({
      where: { job_period: { job, period } },
      data: { finishedAt: new Date(), count: options.countOf(value) },
    })
  }
  return { ran: true, value }
}

async function releasePeriod(job: string, period: string): Promise<void> {
  try {
    await prisma.cronJobRun.deleteMany({ where: { job, period, finishedAt: null } })
  } catch (error) {
    // The claim then expires after STALE_CLAIM_MS
    console.error(`Error releasing cron claim ${job}/${period}:`, error)
  }
}
