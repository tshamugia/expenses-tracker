import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { NextIntlClientProvider } from 'next-intl'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import en from '@/messages/en.json'

const { previewStatement, importStatement, push, toast } = vi.hoisted(() => ({
  previewStatement: vi.fn(),
  importStatement: vi.fn(),
  push: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}))

vi.mock('@/lib/actions/import-actions', () => ({ previewStatement, importStatement }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh: vi.fn() }) }))
vi.mock('sonner', () => ({ toast }))

import { StatementUpload } from './statement-upload'

const PREVIEW = {
  fileName: 'nov.csv',
  headers: ['Date', 'Description', 'Amount'],
  sample: [['03.11.2026', 'SHOP', '-45.20']],
  rowCount: 1,
  detectedBank: null,
  suggestedMapping: { date: 0, description: 1, amount: 2, debit: null, credit: null, currency: null, externalId: null, account: null, invertSign: false, dateOrder: 'auto' },
  presets: [
    { id: 'TBC', verified: false, mapping: null },
    { id: 'BOG', verified: false, mapping: null },
  ],
  defaultCurrency: 'USD',
}

const TBC_MAPPING = { date: 0, description: 1, amount: null, debit: 2, credit: 3, currency: null, externalId: null, account: null, invertSign: false, dateOrder: 'DMY' }
const TBC_PREVIEW = {
  ...PREVIEW,
  headers: ['Date', 'Description', 'Paid Out', 'Paid In'],
  sample: [['02.11.2026', 'POS - GOODWILL', '45.20', '']],
  detectedBank: 'TBC',
  suggestedMapping: TBC_MAPPING,
  presets: [
    { id: 'TBC', verified: false, mapping: TBC_MAPPING },
    { id: 'BOG', verified: false, mapping: null },
  ],
}

function renderUpload() {
  return render(
    <NextIntlClientProvider locale="en" messages={en}>
      <StatementUpload />
    </NextIntlClientProvider>
  )
}

const file = () => new File(['Date,Description,Amount\n03.11.2026,SHOP,-45.20'], 'nov.csv', { type: 'text/csv' })

beforeEach(() => vi.clearAllMocks())

describe('StatementUpload', () => {
  it('shows the suggested mapping and imports with it, then opens the review queue', async () => {
    const user = userEvent.setup()
    previewStatement.mockResolvedValue({ success: true, data: PREVIEW })
    importStatement.mockResolvedValue({
      success: true,
      data: { batchId: 'batch-1', totalRows: 1, autoRows: 0, reviewRows: 1, duplicateRows: 0, skippedRows: 0 },
    })
    renderUpload()

    await user.upload(screen.getByLabelText('Statement file'), file())
    expect(await screen.findByText('1 row found in nov.csv')).toBeInTheDocument()
    expect(screen.getByLabelText('Currency when the file has none')).toHaveValue('USD')
    expect(screen.getByRole('cell', { name: 'SHOP' })).toBeInTheDocument()

    await user.click(screen.getByLabelText('Spending is shown as positive numbers'))
    await user.click(screen.getByRole('button', { name: 'Import' }))

    await waitFor(() => expect(push).toHaveBeenCalledWith('/import/batch-1'))
    const form = importStatement.mock.calls[0][0] as FormData
    expect(form.get('bank')).toBe('CSV')
    expect(form.get('currency')).toBe('USD')
    expect(JSON.parse(form.get('mapping') as string)).toMatchObject({ date: 0, description: 1, amount: 2, invertSign: true })
    expect(toast.success).toHaveBeenCalled()
  })

  it('pre-selects a detected bank, warns that its format is unverified and imports with it', async () => {
    const user = userEvent.setup()
    previewStatement.mockResolvedValue({ success: true, data: TBC_PREVIEW })
    importStatement.mockResolvedValue({
      success: true,
      data: { batchId: 'batch-2', totalRows: 1, autoRows: 0, reviewRows: 1, duplicateRows: 0, skippedRows: 0 },
    })
    renderUpload()

    await user.upload(screen.getByLabelText('Statement file'), file())
    expect(await screen.findByLabelText('Bank')).toHaveValue('TBC')
    expect(screen.getByText('Recognised as TBC Bank.')).toBeInTheDocument()
    expect(screen.getByText(/has not been checked against a real TBC Bank export/)).toBeInTheDocument()

    // A bank whose format doesn't fit the file keeps the current mapping and says so
    await user.selectOptions(screen.getByLabelText('Bank'), 'BOG')
    expect(screen.getByText(/don't match the Bank of Georgia format/)).toBeInTheDocument()
    expect(screen.getByLabelText(/Money out/)).toHaveValue('2')

    await user.selectOptions(screen.getByLabelText('Bank'), 'TBC')
    await user.click(screen.getByRole('button', { name: 'Import' }))
    await waitFor(() => expect(push).toHaveBeenCalledWith('/import/batch-2'))
    const form = importStatement.mock.calls[0][0] as FormData
    expect(form.get('bank')).toBe('TBC')
    expect(JSON.parse(form.get('mapping') as string)).toMatchObject({ debit: 2, credit: 3 })
  })

  it('switches to separate money out / money in columns', async () => {
    const user = userEvent.setup()
    previewStatement.mockResolvedValue({ success: true, data: PREVIEW })
    importStatement.mockResolvedValue({ success: false, error: 'boom' })
    renderUpload()

    await user.upload(screen.getByLabelText('Statement file'), file())
    await user.selectOptions(await screen.findByLabelText('Amounts'), 'split')
    expect(screen.getByLabelText(/Money out/)).toHaveValue('2')
    await user.click(screen.getByRole('button', { name: 'Import' }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Import failed', { description: 'boom' }))
    expect(JSON.parse((importStatement.mock.calls[0][0] as FormData).get('mapping') as string)).toMatchObject({
      amount: null,
      debit: 2,
      credit: null,
    })
    expect(push).not.toHaveBeenCalled()
  })

  it('reports a file the server cannot read and stays on the file picker', async () => {
    const user = userEvent.setup()
    previewStatement.mockResolvedValue({ success: false, error: 'Upload a CSV file' })
    renderUpload()

    await user.upload(screen.getByLabelText('Statement file'), file())
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('Could not read the file', { description: 'Upload a CSV file' })
    )
    expect(screen.getByLabelText('Statement file')).toBeInTheDocument()
  })
})
