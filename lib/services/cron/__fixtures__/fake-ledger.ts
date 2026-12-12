/**
 * In-memory stand-in for prisma.cronJobRun with the same unique-key behaviour
 * (create on an existing (job, period) throws a P2002 error), for tests.
 */

interface Row {
  job: string
  period: string
  startedAt: Date
  finishedAt: Date | null
  count: number | null
}

const rows = new Map<string, Row>()
const key = (job: string, period: string) => `${job}|${period}`

type Where = {
  job: string
  period: string
  finishedAt?: null
  startedAt?: { lt: Date }
}

function matches(row: Row, where: Where): boolean {
  if (where.finishedAt === null && row.finishedAt !== null) return false
  if (where.startedAt && !(row.startedAt < where.startedAt.lt)) return false
  return true
}

export const fakeLedger = {
  rows,
  reset() {
    rows.clear()
  },
}

export const fakePrisma = {
  cronJobRun: {
    async create({ data }: { data: { job: string; period: string; startedAt: Date } }) {
      const k = key(data.job, data.period)
      if (rows.has(k)) {
        throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' })
      }
      const row: Row = { ...data, finishedAt: null, count: null }
      rows.set(k, row)
      return row
    },
    async updateMany({ where, data }: { where: Where; data: Partial<Row> }) {
      const row = rows.get(key(where.job, where.period))
      if (!row || !matches(row, where)) return { count: 0 }
      Object.assign(row, data)
      return { count: 1 }
    },
    async update({
      where,
      data,
    }: {
      where: { job_period: { job: string; period: string } }
      data: Partial<Row>
    }) {
      const row = rows.get(key(where.job_period.job, where.job_period.period))
      if (!row) throw new Error('Record not found')
      Object.assign(row, data)
      return row
    },
    async deleteMany({ where }: { where: Where }) {
      const k = key(where.job, where.period)
      const row = rows.get(k)
      if (!row || !matches(row, where)) return { count: 0 }
      rows.delete(k)
      return { count: 1 }
    },
  },
}
