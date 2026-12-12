/**
 * Closed-month history (Phase 5 §4 `get_monthly_history`) — read-only.
 *
 * For each closed month: income forecast vs actual, Safe-to-Spend, plan
 * completion, the verdict and the net-position components recorded at close,
 * whether the goal set-aside was met, planned vs actual per allocation kind and
 * the conclusions carried into the next plan. A trend block summarizes the
 * window. The numbers are the ones stored when each month was closed
 * (MonthClose / PlanAllocation.actual) — nothing is recomputed or written.
 *
 * Per-month amounts are in that plan's currency; the trend is converted to the
 * user's current default currency.
 */

import prisma from '@/lib/db/prisma'
import { roundMoney } from '@/lib/services/amortization'
import { getCurrencyContext } from '@/lib/services/spend-status-service'
import { convertCurrency, type Currency } from '@/lib/utils/currency-conversion'

export const HISTORY_DEFAULT_MONTHS = 3
export const HISTORY_MAX_MONTHS = 24

export interface KindTotals {
  planned: number
  actual: number | null
}

export interface HistoryMonth {
  month: string
  currency: string
  forecastIncome: number
  actualIncome: number | null
  safeToSpend: number
  completionPct: number
  verdict: string
  netChange: number
  plannedNetChange: number
  components: {
    debtPrincipalPaid: number
    reserveDelta: number
    goalsDelta: number
    newDebt: number
    withdrawals: number
  }
  setAside: { required: number; actual: number; achieved: boolean }
  /** Planned vs actual per allocation kind (MANDATORY, DEBT, RESERVE, GOAL, VARIABLE, FREE). */
  byKind: Record<string, KindTotals>
  conclusions: unknown
  closedAt: Date
}

export interface HistoryTrend {
  months: number
  verdicts: { FORWARD: number; BACK: number; FLAT: number }
  achievedMonths: number
  avgCompletionPct: number | null
  totalNetChange: number
  avgNetChange: number | null
  avgActualIncome: number | null
  /** Latest month's net change vs the average of the earlier ones (needs ≥ 2 months). */
  direction: 'improving' | 'worsening' | 'steady' | null
}

export interface MonthlyHistory {
  /** Oldest → newest. */
  months: HistoryMonth[]
  trend: HistoryTrend
  /** Currency of the trend amounts. */
  currency: string
}

const avg = (xs: number[]): number | null => (xs.length ? roundMoney(xs.reduce((s, x) => s + x, 0) / xs.length) : null)

/**
 * Pure: trend over months (oldest → newest) whose amounts were already
 * converted to one currency. "steady" when the latest net change is within
 * 5% (or 1 unit) of the earlier average.
 */
export function summarizeHistory(
  months: ReadonlyArray<Pick<HistoryMonth, 'verdict' | 'netChange' | 'completionPct' | 'actualIncome' | 'setAside'>>
): HistoryTrend {
  const verdicts = { FORWARD: 0, BACK: 0, FLAT: 0 }
  for (const m of months) {
    if (m.verdict === 'FORWARD' || m.verdict === 'BACK' || m.verdict === 'FLAT') verdicts[m.verdict]++
  }
  const nets = months.map((m) => m.netChange)
  const totalNetChange = roundMoney(nets.reduce((s, n) => s + n, 0))

  let direction: HistoryTrend['direction'] = null
  if (months.length >= 2) {
    const latest = nets[nets.length - 1]
    const earlier = avg(nets.slice(0, -1)) ?? 0
    const tolerance = Math.max(1, Math.abs(earlier) * 0.05)
    direction = latest > earlier + tolerance ? 'improving' : latest < earlier - tolerance ? 'worsening' : 'steady'
  }

  return {
    months: months.length,
    verdicts,
    achievedMonths: months.filter((m) => m.setAside.achieved).length,
    avgCompletionPct: avg(months.map((m) => m.completionPct)),
    totalNetChange,
    avgNetChange: avg(nets),
    avgActualIncome: avg(months.map((m) => m.actualIncome).filter((v): v is number => v !== null)),
    direction,
  }
}

/** The user's last `months` closed months (default 3, max 24), oldest first, plus the trend. */
export async function getMonthlyHistoryForUser(
  userId: string,
  months: number = HISTORY_DEFAULT_MONTHS
): Promise<MonthlyHistory> {
  const take = Number.isInteger(months) ? Math.min(Math.max(months, 1), HISTORY_MAX_MONTHS) : HISTORY_DEFAULT_MONTHS

  const [ctx, plans] = await Promise.all([
    getCurrencyContext(userId),
    prisma.monthlyPlan.findMany({
      where: { userId, status: 'CLOSED', close: { isNot: null } },
      include: { close: true, allocations: { select: { kind: true, planned: true, actual: true } } },
      orderBy: { month: 'desc' },
      take,
    }),
  ])
  const toDefault = (amount: number, currency: string) =>
    convertCurrency(amount, currency as Currency, ctx.defaultCurrency, ctx.usdRate, ctx.eurRate)

  const history: HistoryMonth[] = []
  for (const plan of [...plans].reverse()) {
    const close = plan.close
    if (!close) continue
    const byKind: Record<string, KindTotals> = {}
    for (const a of plan.allocations) {
      const row = (byKind[a.kind] ??= { planned: 0, actual: 0 })
      row.planned = roundMoney(row.planned + Number(a.planned))
      row.actual = a.actual === null || row.actual === null ? null : roundMoney(row.actual + Number(a.actual))
    }
    history.push({
      month: plan.month,
      currency: plan.currency,
      forecastIncome: Number(plan.forecastIncome),
      actualIncome: plan.actualIncome === null ? null : Number(plan.actualIncome),
      safeToSpend: Number(plan.safeToSpend),
      completionPct: Number(close.completionPct),
      verdict: close.verdict,
      netChange: Number(close.netChange),
      plannedNetChange: Number(close.plannedNetChange),
      components: {
        debtPrincipalPaid: Number(close.debtPrincipalDelta),
        reserveDelta: Number(close.reserveDelta),
        goalsDelta: Number(close.goalsDelta),
        newDebt: Number(close.newDebt),
        withdrawals: Number(close.withdrawals),
      },
      setAside: {
        required: Number(close.requiredSetAside),
        actual: Number(close.actualSetAside),
        achieved: close.achieved,
      },
      byKind,
      conclusions: close.conclusions,
      closedAt: close.closedAt,
    })
  }

  const trend = summarizeHistory(
    history.map((m) => ({
      verdict: m.verdict,
      completionPct: m.completionPct,
      setAside: m.setAside,
      netChange: roundMoney(toDefault(m.netChange, m.currency)),
      actualIncome: m.actualIncome === null ? null : roundMoney(toDefault(m.actualIncome, m.currency)),
    }))
  )

  return { months: history, trend, currency: ctx.defaultCurrency }
}
