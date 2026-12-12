/**
 * Response body of the combined cron endpoint. Keeps the fields the endpoint
 * returned before the jobs were split (accruedCount, sentCount, ...) and adds
 * the per-job results under `jobs`.
 */

import type { CronJobName, CronJobResult } from './jobs'

export function summarizeCronRun(results: CronJobResult[], durationMs: number) {
  const countOf = (job: CronJobName) => results.find((r) => r.job === job)?.count ?? 0
  const errors = results.flatMap((r) => r.errors)

  return {
    success: results.every((r) => r.status !== 'failed'),
    accruedCount: countOf('income-accrual'),
    recurringPaymentsCreated: countOf('recurring-payments'),
    sentCount: countOf('payment-reminders') + countOf('debt-reminders'),
    reserveRecalcCount: countOf('reserve-recalc'),
    plansGenerated: countOf('plan-generation'),
    monthsAutoClosed: countOf('month-auto-close'),
    closeReminders: countOf('month-close-reminders'),
    errorCount: errors.length,
    errors,
    jobs: results,
    duration: durationMs,
    timestamp: new Date().toISOString(),
  }
}
