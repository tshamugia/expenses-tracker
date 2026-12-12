/**
 * "Can I afford X?" (Phase 5 §4, scenario ს3) — read-only.
 *
 * Answers against the user's real numbers: what is left of this month's
 * Safe-to-Spend, how much goal money could cover the rest (and how far each
 * goal would slip), and how many months of free money waiting would take.
 * The emergency fund is never offered as a source.
 *
 * `assessAffordability` is the pure engine; `checkAffordabilityForUser`
 * gathers the inputs from the same builders the app uses (buildPlanView for
 * Safe-to-Spend, computeProgress for goal savings) and converts everything to
 * the user's default currency. Nothing is written.
 */

import prisma from '@/lib/db/prisma'
import { roundMoney } from '@/lib/services/amortization'
import { computeProgress } from '@/lib/services/goal-overview'
import { buildPlanView } from '@/lib/services/plan-view'
import { toMonthKey } from '@/lib/services/plan-input'
import { getCurrencyContext } from '@/lib/services/spend-status-service'
import { convertCurrency, type Currency } from '@/lib/utils/currency-conversion'

export type AffordabilityVerdict = 'fits_free' | 'fits_with_goal_money' | 'does_not_fit'

export interface AffordabilityGoal {
  id: string
  name: string
  /** Saved so far, in the default currency. */
  saved: number
  /** Planned monthly contribution in the default currency (null/0 = none). */
  monthlyContribution: number | null
  /** 1 = most important. Least important goals are drawn from first. */
  priority: number
}

export interface AffordabilityInput {
  amount: number
  /** What is left of this month's Safe-to-Spend; null when the month has no plan. */
  freeRemaining: number | null
  /** The plan's monthly free money (FREE allocation) — the saving pace for "wait". */
  monthlyFree: number
  goals: AffordabilityGoal[]
}

export interface GoalDraw {
  goalId: string
  name: string
  amount: number
  /** Months the goal slips at its planned contribution; null when it has none. */
  delayMonths: number | null
}

export type AffordabilityOption =
  | { kind: 'buy_now_from_free'; freeAfter: number }
  | { kind: 'buy_now_with_goal_money'; fromFree: number; fromGoals: GoalDraw[] }
  | { kind: 'wait'; months: number; savePerMonth: number }

export interface AffordabilityAssessment {
  verdict: AffordabilityVerdict
  amount: number
  freeRemaining: number
  /** Free money left after buying from free money alone (negative = short). */
  freeAfter: number
  /** Part of the amount free money does not cover. */
  shortfall: number
  /** Total saved in goals other than the emergency fund. */
  goalMoneyAvailable: number
  options: AffordabilityOption[]
}

/** Pure: the verdict and the ways to pay for `amount`. All money in one currency. */
export function assessAffordability(input: AffordabilityInput): AffordabilityAssessment {
  const amount = roundMoney(input.amount)
  const free = Math.max(0, roundMoney(input.freeRemaining ?? 0))
  const freeAfter = roundMoney(free - amount)
  const shortfall = Math.max(0, roundMoney(amount - free))
  const fundable = input.goals.filter((g) => g.saved > 0)
  const goalMoneyAvailable = roundMoney(fundable.reduce((s, g) => s + g.saved, 0))

  const options: AffordabilityOption[] = []
  let verdict: AffordabilityVerdict

  if (shortfall === 0) {
    verdict = 'fits_free'
    options.push({ kind: 'buy_now_from_free', freeAfter })
  } else {
    if (goalMoneyAvailable >= shortfall) {
      verdict = 'fits_with_goal_money'
      // Least important goal first; ties keep their order.
      const order = [...fundable].sort((a, b) => b.priority - a.priority)
      const draws: GoalDraw[] = []
      let left = shortfall
      for (const g of order) {
        if (left <= 0) break
        const take = roundMoney(Math.min(g.saved, left))
        left = roundMoney(left - take)
        const monthly = g.monthlyContribution ?? 0
        draws.push({
          goalId: g.id,
          name: g.name,
          amount: take,
          delayMonths: monthly > 0 ? Math.ceil(take / monthly) : null,
        })
      }
      options.push({ kind: 'buy_now_with_goal_money', fromFree: free, fromGoals: draws })
    } else {
      verdict = 'does_not_fit'
    }
    const monthlyFree = roundMoney(input.monthlyFree)
    if (monthlyFree > 0) {
      options.push({ kind: 'wait', months: Math.ceil(shortfall / monthlyFree), savePerMonth: monthlyFree })
    }
  }

  return { verdict, amount, freeRemaining: free, freeAfter, shortfall, goalMoneyAvailable, options }
}

export interface AffordabilityResult extends AffordabilityAssessment {
  /** Default currency every amount above is expressed in. */
  currency: string
  requested: { amount: number; currency: string }
  month: string
  /** Status of this month's plan; null when it has none (free money counted as 0). */
  planStatus: string | null
  /** The emergency fund is never counted as a source. */
  reserveExcluded: true
}

const FUNDABLE_GOAL_STATUSES = ['ACTIVE', 'PAUSED', 'ACHIEVED'] as const

/** Gather the user's numbers and assess `amount` (in `currency`, default: the user's default). */
export async function checkAffordabilityForUser(
  userId: string,
  input: { amount: number; currency?: Currency },
  now: Date = new Date()
): Promise<AffordabilityResult> {
  const ctx = await getCurrencyContext(userId)
  const toDefault = (amount: number, currency: string) =>
    convertCurrency(amount, currency as Currency, ctx.defaultCurrency, ctx.usdRate, ctx.eurRate)

  const month = toMonthKey(now)
  const requestedCurrency = input.currency ?? ctx.defaultCurrency

  const [planRow, goals] = await Promise.all([
    prisma.monthlyPlan.findUnique({
      where: { userId_month: { userId, month } },
      select: { id: true },
    }),
    prisma.goal.findMany({
      where: { userId, isEmergencyFund: false, status: { in: [...FUNDABLE_GOAL_STATUSES] } },
      include: { contributions: { select: { amount: true } } },
      orderBy: { priority: 'asc' },
    }),
  ])
  const plan = planRow ? await buildPlanView(userId, planRow.id, now) : null

  const assessment = assessAffordability({
    amount: toDefault(input.amount, requestedCurrency),
    freeRemaining: plan ? toDefault(plan.safeToSpendMonth, plan.plan.currency) : null,
    monthlyFree: plan ? toDefault(plan.plan.safeToSpend, plan.plan.currency) : 0,
    goals: goals.map((g) => {
      const progress = computeProgress(g, g.contributions, now)
      return {
        id: g.id,
        name: g.name,
        saved: roundMoney(toDefault(Math.max(0, progress.saved), g.currency)),
        monthlyContribution:
          g.monthlyContribution === null ? null : roundMoney(toDefault(Number(g.monthlyContribution), g.currency)),
        priority: g.priority,
      }
    }),
  })

  return {
    ...assessment,
    currency: ctx.defaultCurrency,
    requested: { amount: input.amount, currency: requestedCurrency },
    month,
    planStatus: plan?.plan.status ?? null,
    reserveExcluded: true,
  }
}
