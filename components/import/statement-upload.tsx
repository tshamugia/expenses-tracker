'use client'

/**
 * Upload step of the statement import (Phase 6A): pick a file → the server
 * reads it and suggests which column holds what → the user checks the
 * mapping → import. The batch then opens in the review queue.
 */

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { FileUp } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { importStatement, previewStatement } from '@/lib/actions/import-actions'
import type { ColumnMapping, StatementPreview } from '@/types/import-types'
import { NativeSelect } from './native-select'

const CURRENCIES = ['GEL', 'USD', 'EUR'] as const

type ColumnField = 'date' | 'description' | 'amount' | 'debit' | 'credit' | 'currency' | 'externalId' | 'account'

export function StatementUpload() {
  const t = useTranslations('Import')
  const router = useRouter()
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<StatementPreview | null>(null)
  const [mapping, setMapping] = useState<ColumnMapping | null>(null)
  const [currency, setCurrency] = useState<string>('GEL')
  const [bank, setBank] = useState<string>('CSV')
  const [isReading, startReading] = useTransition()
  const [isImporting, startImporting] = useTransition()

  const reset = () => {
    setFile(null)
    setPreview(null)
    setMapping(null)
  }

  const handleFile = (selected: File | null) => {
    reset()
    if (!selected) return
    setFile(selected)
    startReading(async () => {
      const form = new FormData()
      form.set('file', selected)
      const result = await previewStatement(form)
      if (result.success && result.data) {
        setPreview(result.data)
        setMapping(result.data.suggestedMapping)
        setCurrency(result.data.defaultCurrency)
        setBank(result.data.detectedBank ?? 'CSV')
      } else {
        toast.error(t('upload.readFailed'), { description: result.error })
        setFile(null)
      }
    })
  }

  const handleImport = () => {
    if (!file || !mapping) return
    startImporting(async () => {
      const form = new FormData()
      form.set('file', file)
      form.set('bank', bank)
      form.set('mapping', JSON.stringify(mapping))
      form.set('currency', currency)
      const result = await importStatement(form)
      if (result.success && result.data) {
        const s = result.data
        toast.success(t('imported'), {
          description: t('summary', {
            total: s.totalRows,
            review: s.reviewRows,
            duplicates: s.duplicateRows,
            skipped: s.skippedRows,
          }),
        })
        reset()
        router.push(`/import/${s.batchId}`)
      } else {
        toast.error(t('importFailed'), { description: result.error })
      }
    })
  }

  const selectedPreset = preview?.presets.find((p) => p.id === bank) ?? null
  const handleBank = (value: string) => {
    setBank(value)
    const preset = preview?.presets.find((p) => p.id === value)
    if (preset?.mapping) setMapping(preset.mapping)
  }

  const setColumn = (field: ColumnField, value: string) => {
    setMapping((m) => (m ? { ...m, [field]: value === '' ? null : Number(value) } : m))
  }

  const amountMode = mapping && mapping.amount !== null && mapping.amount !== undefined ? 'signed' : 'split'
  const setAmountMode = (mode: 'signed' | 'split') => {
    setMapping((m) => {
      if (!m) return m
      if (mode === 'signed') return { ...m, amount: m.debit ?? m.credit ?? 0, debit: null, credit: null }
      return { ...m, debit: m.amount ?? 0, credit: null, amount: null, invertSign: false }
    })
  }

  const columnSelect = (field: ColumnField, label: string, optional = false) => {
    if (!preview || !mapping) return null
    const value = mapping[field]
    return (
      <div className="space-y-1.5">
        <Label htmlFor={`map-${field}`}>
          {label}
          {optional && <span className="ml-1 text-xs text-muted-foreground">({t('mapping.optional')})</span>}
        </Label>
        <NativeSelect
          id={`map-${field}`}
          value={value === null || value === undefined ? '' : String(value)}
          onChange={(e) => setColumn(field, e.target.value)}
        >
          {optional && <option value="">{t('mapping.none')}</option>}
          {preview.headers.map((h, i) => (
            <option key={i} value={i}>
              {h}
            </option>
          ))}
        </NativeSelect>
      </div>
    )
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{preview ? t('mapping.title') : t('upload.title')}</CardTitle>
        <CardDescription>{preview ? t('mapping.description') : t('upload.fileHint')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {!preview && (
          <div className="space-y-2">
            <Label htmlFor="statement-file">{t('upload.fileLabel')}</Label>
            <Input
              id="statement-file"
              type="file"
              accept=".csv,.txt,.tsv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              disabled={isReading}
              onChange={(e) => handleFile(e.target.files?.[0] ?? null)}
            />
            {isReading && <p className="text-sm text-muted-foreground">{t('upload.reading')}</p>}
            <details className="text-sm text-muted-foreground">
              <summary className="cursor-pointer">{t('bank.howTo')}</summary>
              <p className="mt-2">{t('bank.howToText')}</p>
            </details>
          </div>
        )}

        {preview && mapping && (
          <>
            <p className="text-sm text-muted-foreground">
              {t('mapping.rowsFound', { count: preview.rowCount, fileName: preview.fileName })}
            </p>

            <div className="space-y-2">
              <div className="space-y-1.5 sm:max-w-sm">
                <Label htmlFor="statement-bank">{t('bank.label')}</Label>
                <NativeSelect id="statement-bank" value={bank} onChange={(e) => handleBank(e.target.value)}>
                  <option value="CSV">{t('bank.CSV')}</option>
                  {preview.presets.map((p) => (
                    <option key={p.id} value={p.id}>
                      {t(`bank.${p.id}` as 'bank.TBC')}
                    </option>
                  ))}
                </NativeSelect>
              </div>
              {preview.detectedBank && preview.detectedBank === bank && (
                <p className="text-sm text-muted-foreground">
                  {t('bank.detected', { bank: t(`bank.${bank}` as 'bank.TBC') })}
                </p>
              )}
              {selectedPreset && !selectedPreset.mapping && (
                <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                  {t('bank.noMatch', { bank: t(`bank.${bank}` as 'bank.TBC') })}
                </p>
              )}
              {selectedPreset && selectedPreset.mapping && !selectedPreset.verified && (
                <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                  {t('bank.unverified', { bank: t(`bank.${bank}` as 'bank.TBC') })}
                </p>
              )}
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              {columnSelect('date', t('mapping.date'))}
              {columnSelect('description', t('mapping.descriptionColumn'))}

              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="map-amount-mode">{t('mapping.amountMode')}</Label>
                <NativeSelect
                  id="map-amount-mode"
                  value={amountMode}
                  onChange={(e) => setAmountMode(e.target.value as 'signed' | 'split')}
                >
                  <option value="signed">{t('mapping.signed')}</option>
                  <option value="split">{t('mapping.split')}</option>
                </NativeSelect>
              </div>

              {amountMode === 'signed' ? (
                <>
                  {columnSelect('amount', t('mapping.amount'))}
                  <label className="flex items-center gap-2 self-end pb-2 text-sm">
                    <input
                      type="checkbox"
                      checked={!!mapping.invertSign}
                      onChange={(e) => setMapping({ ...mapping, invertSign: e.target.checked })}
                    />
                    {t('mapping.invertSign')}
                  </label>
                </>
              ) : (
                <>
                  {columnSelect('debit', t('mapping.debit'), true)}
                  {columnSelect('credit', t('mapping.credit'), true)}
                </>
              )}

              {columnSelect('currency', t('mapping.currency'), true)}
              <div className="space-y-1.5">
                <Label htmlFor="map-default-currency">{t('mapping.defaultCurrency')}</Label>
                <NativeSelect
                  id="map-default-currency"
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value)}
                >
                  {CURRENCIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </NativeSelect>
              </div>

              {columnSelect('externalId', t('mapping.externalId'), true)}
              {columnSelect('account', t('mapping.account'), true)}

              <div className="space-y-1.5">
                <Label htmlFor="map-date-order">{t('mapping.dateOrder')}</Label>
                <NativeSelect
                  id="map-date-order"
                  value={mapping.dateOrder ?? 'auto'}
                  onChange={(e) =>
                    setMapping({ ...mapping, dateOrder: e.target.value as ColumnMapping['dateOrder'] })
                  }
                >
                  <option value="auto">{t('mapping.dateAuto')}</option>
                  <option value="DMY">{t('mapping.dmy')}</option>
                  <option value="MDY">{t('mapping.mdy')}</option>
                  <option value="YMD">{t('mapping.ymd')}</option>
                </NativeSelect>
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-sm font-medium">{t('mapping.sample')}</p>
              <div className="overflow-x-auto rounded-md border">
                <table className="w-full text-xs">
                  <thead className="bg-muted/50">
                    <tr>
                      {preview.headers.map((h, i) => (
                        <th key={i} className="whitespace-nowrap px-2 py-1.5 text-left font-medium">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {preview.sample.map((row, r) => (
                      <tr key={r} className="border-t">
                        {row.map((c, i) => (
                          <td key={i} className="max-w-[16rem] truncate whitespace-nowrap px-2 py-1.5">
                            {c}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button onClick={handleImport} disabled={isImporting} className="gap-1">
                <FileUp className="h-4 w-4" />
                {isImporting ? t('mapping.importing') : t('mapping.import')}
              </Button>
              <Button variant="outline" onClick={reset} disabled={isImporting}>
                {t('mapping.chooseAnother')}
              </Button>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  )
}
