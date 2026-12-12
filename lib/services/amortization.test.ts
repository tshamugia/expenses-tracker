import { describe, expect, it } from 'vitest'
import {
  buildSchedule,
  buildScheduleFromPayment,
  calcAnnuityPayment,
  calcTermMonths,
  rankDebtsForExtra,
  remainingPrincipalOf,
  rescheduleAfterPayment,
  roundMoney,
  simulateExtraMonthly,
  simulateLumpSum,
  summarizeSchedule,
  type ScheduleRow,
} from './amortization'

const D = (y: number, m: number, d: number) => new Date(y, m - 1, d)

const sum = (rows: ScheduleRow[], key: keyof ScheduleRow) =>
  roundMoney(rows.reduce((s, r) => s + (r[key] as number), 0))

describe('roundMoney', () => {
  it('rounds to 2 decimals half up', () => {
    expect(roundMoney(249.615)).toBe(249.62)
    expect(roundMoney(0.005)).toBe(0.01)
    expect(roundMoney(100)).toBe(100)
  })
})

describe('calcAnnuityPayment', () => {
  it('matches the bank-calculator benchmark: 5000 @ 18% / 24m → 249.62', () => {
    expect(calcAnnuityPayment(5000, 18, 24)).toBe(249.62)
  })

  it('0% rate → payment = principal / term', () => {
    expect(calcAnnuityPayment(1200, 0, 12)).toBe(100)
    expect(calcAnnuityPayment(5000, 0, 24)).toBe(208.33)
  })

  it('throws on a non-positive term', () => {
    expect(() => calcAnnuityPayment(5000, 18, 0)).toThrow()
  })
})

describe('calcTermMonths', () => {
  it('inverts calcAnnuityPayment (payment 249.62 @ 18% → 24 months)', () => {
    expect(calcTermMonths(5000, 18, 249.62)).toBe(24)
  })

  it('0% rate → ceil(principal / payment)', () => {
    expect(calcTermMonths(1000, 0, 100)).toBe(10)
    expect(calcTermMonths(1000, 0, 99)).toBe(11)
  })

  it('rounds a partial final month up', () => {
    // 5000 @ 18% at 300/mo amortizes in ~19.3 months → 20
    expect(calcTermMonths(5000, 18, 300)).toBe(20)
  })

  it('throws when the payment ≤ first-month interest (never amortizes)', () => {
    // first-month interest on 5000 @ 18% is 75
    expect(() => calcTermMonths(5000, 18, 75)).toThrow(/never be paid off/i)
    expect(() => calcTermMonths(5000, 18, 50)).toThrow()
  })
})

describe('buildSchedule', () => {
  const schedule = buildSchedule({
    principal: 5000,
    annualRatePct: 18,
    termMonths: 24,
    firstPaymentDate: D(2026, 1, 15),
  })

  it('produces exactly termMonths rows', () => {
    expect(schedule).toHaveLength(24)
    expect(schedule[0].seq).toBe(1)
    expect(schedule[23].seq).toBe(24)
  })

  it('final remainingPrincipal is exactly 0', () => {
    expect(schedule[23].remainingPrincipal).toBe(0)
  })

  it('principalPart sums to the original principal', () => {
    expect(sum(schedule, 'principalPart')).toBe(5000)
  })

  it('interest + principal equals payment on every row', () => {
    for (const row of schedule) {
      expect(roundMoney(row.interestPart + row.principalPart)).toBe(row.payment)
    }
  })

  it('sum of payments equals sum of interest + sum of principal', () => {
    expect(sum(schedule, 'payment')).toBe(
      roundMoney(sum(schedule, 'interestPart') + sum(schedule, 'principalPart'))
    )
  })

  it('first row splits into interest 75 / principal 174.62', () => {
    expect(schedule[0].interestPart).toBe(75)
    expect(schedule[0].principalPart).toBe(174.62)
  })

  it('advances dueDate one month per row, clamping month-ends (Jan 31 → Feb 28)', () => {
    const monthEnd = buildSchedule({
      principal: 1000,
      annualRatePct: 12,
      termMonths: 3,
      firstPaymentDate: D(2026, 1, 31),
    })
    expect(monthEnd[0].dueDate).toEqual(D(2026, 1, 31))
    // 2026 is not a leap year → Feb 28 (date-fns addMonths clamps)
    expect(monthEnd[1].dueDate).toEqual(D(2026, 2, 28))
    expect(monthEnd[2].dueDate).toEqual(D(2026, 3, 31))
  })

  it('handles a 0% loan (equal principal, no interest)', () => {
    const zero = buildSchedule({
      principal: 1200,
      annualRatePct: 0,
      termMonths: 12,
      firstPaymentDate: D(2026, 1, 1),
    })
    expect(zero).toHaveLength(12)
    expect(sum(zero, 'interestPart')).toBe(0)
    expect(sum(zero, 'principalPart')).toBe(1200)
    expect(zero[11].remainingPrincipal).toBe(0)
  })
})

describe('buildScheduleFromPayment', () => {
  it('regular installments keep the given payment, last row clears the balance', () => {
    const schedule = buildScheduleFromPayment({
      principal: 5000,
      annualRatePct: 18,
      monthlyPayment: 300,
      firstPaymentDate: D(2026, 1, 15),
    })
    // 5000 @ 18% at 300/mo → 20 months (matches calcTermMonths)
    expect(schedule).toHaveLength(20)
    expect(schedule[0].payment).toBe(300)
    expect(schedule[schedule.length - 1].remainingPrincipal).toBe(0)
    expect(sum(schedule, 'principalPart')).toBe(5000)
    // last installment is the smaller remainder
    expect(schedule[schedule.length - 1].payment).toBeLessThanOrEqual(300)
  })

  it('throws when the payment never amortizes the balance', () => {
    expect(() =>
      buildScheduleFromPayment({
        principal: 5000,
        annualRatePct: 18,
        monthlyPayment: 70,
        firstPaymentDate: D(2026, 1, 15),
      })
    ).toThrow(/never be paid off/i)
  })
})

describe('summarizeSchedule', () => {
  it('totals interest, principal and end date', () => {
    const schedule = buildSchedule({
      principal: 5000,
      annualRatePct: 18,
      termMonths: 24,
      firstPaymentDate: D(2026, 1, 15),
    })
    const summary = summarizeSchedule(schedule)
    expect(summary.totalPrincipal).toBe(5000)
    expect(summary.totalPaid).toBe(
      roundMoney(summary.totalPrincipal + summary.totalInterest)
    )
    expect(summary.totalInterest).toBeGreaterThan(900)
    expect(summary.totalInterest).toBeLessThan(1000)
    expect(summary.endDate).toEqual(D(2027, 12, 15))
  })

  it('returns null end date for an empty schedule', () => {
    expect(summarizeSchedule([]).endDate).toBeNull()
  })
})

describe('remainingPrincipalOf', () => {
  const schedule = buildSchedule({
    principal: 10000,
    annualRatePct: 18,
    termMonths: 24,
    firstPaymentDate: D(2026, 1, 15),
  })
  const withPaid = (paidCount: number) =>
    schedule.map((row) => ({ ...row, paid: row.seq <= paidCount }))

  it('is the full principal when nothing is paid', () => {
    expect(remainingPrincipalOf(withPaid(0))).toBe(10000)
  })

  it('equals the balance after the last paid installment (issue #17)', () => {
    const rows = withPaid(3)
    const remaining = remainingPrincipalOf(rows)
    expect(remaining).toBe(schedule[2].remainingPrincipal)
    expect(remaining).toBeGreaterThan(8000)
    // The final row's remainingPrincipal is always 0 — never the answer.
    expect(schedule[23].remainingPrincipal).toBe(0)
    expect(remaining).not.toBe(0)
  })

  it('does not depend on row order', () => {
    const rows = withPaid(5)
    expect(remainingPrincipalOf([...rows].reverse())).toBe(remainingPrincipalOf(rows))
  })

  it('is 0 when every installment is paid, and for an empty schedule', () => {
    expect(remainingPrincipalOf(withPaid(24))).toBe(0)
    expect(remainingPrincipalOf([])).toBe(0)
  })
})

describe('simulateExtraMonthly', () => {
  const base = buildSchedule({
    principal: 5000,
    annualRatePct: 18,
    termMonths: 24,
    firstPaymentDate: D(2026, 1, 15),
  })

  it('extra = 0 changes nothing', () => {
    const result = simulateExtraMonthly(base, 1, 0, 18)
    expect(result.monthsSaved).toBe(0)
    expect(result.interestSaved).toBe(0)
  })

  it('a large extra shortens the term sharply and saves interest', () => {
    const result = simulateExtraMonthly(base, 1, 200, 18)
    expect(result.monthsSaved).toBeGreaterThan(9)
    expect(result.interestSaved).toBeGreaterThan(0)
    expect(result.newSchedule[result.newSchedule.length - 1].remainingPrincipal).toBe(0)
  })

  it('interestSaved equals old total interest minus new total interest', () => {
    const result = simulateExtraMonthly(base, 1, 100, 18)
    const oldInterest = sum(base, 'interestPart')
    const newInterest = sum(result.newSchedule, 'interestPart')
    expect(result.interestSaved).toBe(roundMoney(oldInterest - newInterest))
  })

  it('applies the extra only from the given seq onward (paid rows untouched)', () => {
    const result = simulateExtraMonthly(base, 5, 300, 18)
    expect(result.newSchedule.slice(0, 4)).toEqual(base.slice(0, 4))
  })
})

describe('simulateLumpSum', () => {
  const base = buildSchedule({
    principal: 5000,
    annualRatePct: 18,
    termMonths: 24,
    firstPaymentDate: D(2026, 1, 15),
  })

  it('a lump ≥ remaining principal closes the debt that same month', () => {
    const result = simulateLumpSum(base, 1, 6000, 18)
    // only the current row remains
    expect(result.newSchedule).toHaveLength(1)
    expect(result.newSchedule[0].remainingPrincipal).toBe(0)
    expect(result.monthsSaved).toBe(23)
  })

  it('a partial lump shortens the term and saves interest', () => {
    const result = simulateLumpSum(base, 1, 2000, 18)
    expect(result.monthsSaved).toBeGreaterThan(0)
    expect(result.interestSaved).toBeGreaterThan(0)
    expect(result.newSchedule[result.newSchedule.length - 1].remainingPrincipal).toBe(0)
  })

  it('keeps the installment amount unchanged after a partial lump', () => {
    const result = simulateLumpSum(base, 1, 2000, 18)
    // regular installments (all but the last) keep the annuity amount
    expect(result.newSchedule[0].payment).toBe(base[0].payment)
  })
})

describe('rankDebtsForExtra', () => {
  const debts = [
    { id: 'a', annualRatePct: 12, remainingPrincipal: 3000 },
    { id: 'b', annualRatePct: 24, remainingPrincipal: 8000 },
    { id: 'c', annualRatePct: 18, remainingPrincipal: 1000 },
  ]

  it('avalanche ranks by highest rate first', () => {
    expect(rankDebtsForExtra(debts, 'avalanche').map((d) => d.id)).toEqual([
      'b',
      'c',
      'a',
    ])
  })

  it('snowball ranks by smallest balance first', () => {
    expect(rankDebtsForExtra(debts, 'snowball').map((d) => d.id)).toEqual([
      'c',
      'a',
      'b',
    ])
  })

  it('keeps a stable order on ties', () => {
    const tied = [
      { id: 'x', annualRatePct: 18, remainingPrincipal: 5000 },
      { id: 'y', annualRatePct: 18, remainingPrincipal: 2000 },
      { id: 'z', annualRatePct: 18, remainingPrincipal: 2000 },
    ]
    expect(rankDebtsForExtra(tied, 'avalanche').map((d) => d.id)).toEqual([
      'x',
      'y',
      'z',
    ])
    expect(rankDebtsForExtra(tied, 'snowball').map((d) => d.id)).toEqual([
      'y',
      'z',
      'x',
    ])
  })
})

describe('due dates after a prepayment (end-of-month first payment)', () => {
  // First payment on Jan 31: Feb clamps to the 28th, but March is the 31st again.
  const first = D(2026, 1, 31)
  const base = buildSchedule({
    principal: 5000,
    annualRatePct: 18,
    termMonths: 24,
    firstPaymentDate: first,
  })
  it('buildSchedule only clamps the short month', () => {
    expect(base[1].dueDate).toEqual(D(2026, 2, 28))
    expect(base[2].dueDate).toEqual(D(2026, 3, 31))
  })

  it('a lump sum starting at a clamped row keeps later rows on the 31st', () => {
    const result = simulateLumpSum(base, 2, 1000, 18, first)
    const tail = result.newSchedule.slice(1)
    expect(tail[0].dueDate).toEqual(D(2026, 2, 28))
    expect(tail[1].dueDate).toEqual(D(2026, 3, 31))
    expect(tail[2].dueDate).toEqual(D(2026, 4, 30))
    expect(tail[3].dueDate).toEqual(D(2026, 5, 31))
  })

  it('extra monthly from a clamped row keeps later rows on the original day', () => {
    const result = simulateExtraMonthly(base, 2, 100, 18, first)
    expect(result.newSchedule[2].dueDate).toEqual(D(2026, 3, 31))
    expect(result.newSchedule[4].dueDate).toEqual(D(2026, 5, 31))
  })

  it('without an explicit first date, counts from the seq-1 row', () => {
    const result = simulateLumpSum(base, 2, 1000, 18)
    expect(result.newSchedule[2].dueDate).toEqual(D(2026, 3, 31))
  })

  it('a second prepayment does not drift either', () => {
    const once = simulateLumpSum(base, 2, 1000, 18, first).newSchedule
    const twice = simulateLumpSum(once, 4, 500, 18, first).newSchedule
    expect(twice.find((r) => r.seq === 5)?.dueDate).toEqual(D(2026, 5, 31))
    expect(twice.find((r) => r.seq === 7)?.dueDate).toEqual(D(2026, 7, 31))
  })
})

describe('rescheduleAfterPayment', () => {
  const first = D(2026, 1, 15)
  const base = buildSchedule({
    principal: 5000,
    annualRatePct: 18,
    termMonths: 24,
    firstPaymentDate: first,
  })
  const regular = base[0].payment // 249.62
  const run = (seqIdx: number, amountPaid: number) =>
    rescheduleAfterPayment({
      row: base[seqIdx],
      amountPaid,
      monthlyPayment: regular,
      annualRatePct: 18,
      firstPaymentDate: first,
    })

  it('an underpayment only clears what the money covered and lengthens the term', () => {
    const { paidRow, tail } = run(0, 150)
    expect(paidRow.interestPart).toBe(base[0].interestPart) // 75.00
    expect(paidRow.principalPart).toBe(roundMoney(150 - base[0].interestPart))
    expect(paidRow.payment).toBe(150)
    expect(paidRow.remainingPrincipal).toBe(roundMoney(5000 - (150 - 75)))
    // the shortfall is still owed: more rows than the original 23 left
    expect(tail.length).toBeGreaterThan(23)
    expect(tail[0].seq).toBe(2)
    expect(sum(tail, 'principalPart')).toBe(paidRow.remainingPrincipal)
    expect(tail[tail.length - 1].remainingPrincipal).toBe(0)
  })

  it('an overpayment clears more principal and shortens the term', () => {
    const { paidRow, tail } = run(0, 1249.62)
    expect(paidRow.principalPart).toBe(roundMoney(base[0].principalPart + 1000))
    expect(tail.length).toBeLessThan(23)
    expect(sum(tail, 'principalPart')).toBe(paidRow.remainingPrincipal)
  })

  it('an amount below the interest adds the shortfall to the balance', () => {
    const { paidRow } = run(0, 50)
    expect(paidRow.principalPart).toBe(-25)
    expect(paidRow.remainingPrincipal).toBe(5025)
  })

  it('an amount above the whole balance closes the debt with no tail', () => {
    const { paidRow, tail } = run(22, 5000)
    const opening = roundMoney(base[22].remainingPrincipal + base[22].principalPart)
    expect(paidRow.principalPart).toBe(opening)
    expect(paidRow.remainingPrincipal).toBe(0)
    expect(tail).toEqual([])
  })

  it('underpaying the last installment appends a new row for what is left', () => {
    const last = base[23]
    const { paidRow, tail } = run(23, roundMoney(last.payment - 100))
    expect(paidRow.remainingPrincipal).toBe(100)
    expect(tail).toHaveLength(1)
    expect(tail[0].seq).toBe(25)
    expect(tail[0].dueDate).toEqual(D(2028, 1, 15))
  })

  it('keeps the tail on the first payment day of month', () => {
    const endOfMonth = D(2026, 1, 31)
    const eom = buildSchedule({ principal: 5000, annualRatePct: 18, termMonths: 24, firstPaymentDate: endOfMonth })
    const { tail } = rescheduleAfterPayment({
      row: eom[1], // Feb 28 (clamped)
      amountPaid: 200,
      monthlyPayment: regular,
      annualRatePct: 18,
      firstPaymentDate: endOfMonth,
    })
    expect(tail[0].dueDate).toEqual(D(2026, 3, 31))
  })

  it('throws when the regular payment can no longer amortize the balance', () => {
    expect(() =>
      rescheduleAfterPayment({
        row: base[0],
        amountPaid: 1,
        monthlyPayment: 75.5,
        annualRatePct: 18,
        firstPaymentDate: first,
      })
    ).toThrow(/never be paid off/)
  })
})
