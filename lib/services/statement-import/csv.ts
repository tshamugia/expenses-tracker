/**
 * CSV reading for statement import (Phase 6A). Pure — no DB, no I/O.
 *
 * Banks and spreadsheet apps write CSV in several dialects: comma, semicolon
 * (Excel with a comma decimal separator) or tab separated, UTF-8 with or
 * without a BOM, sometimes UTF-16 ("Unicode text") or a legacy code page.
 */

/** Decode raw file bytes: UTF-8 (BOM stripped), UTF-16 by BOM, else Windows-1251. */
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2))
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2))
  const body = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? bytes.subarray(3) : bytes
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(body)
  } catch {
    // Not valid UTF-8: an old export in the Windows Cyrillic code page
    return new TextDecoder('windows-1251').decode(body)
  }
}

const DELIMITERS = [',', ';', '\t'] as const

/**
 * The delimiter that splits the first lines into the most consistent number
 * of fields. Quoted sections are skipped so a comma inside "SHOP, TBILISI"
 * does not count.
 */
export function detectDelimiter(text: string): string {
  const lines = text.split(/\r\n|\n|\r/).filter((l) => l.trim() !== '').slice(0, 20)
  let best: string = ','
  let bestScore = -1
  for (const d of DELIMITERS) {
    const counts = lines.map((line) => countOutsideQuotes(line, d))
    const max = Math.max(0, ...counts)
    if (max === 0) continue
    // Lines with the most common non-zero count, weighted by that count
    const freq = new Map<number, number>()
    for (const c of counts) if (c > 0) freq.set(c, (freq.get(c) ?? 0) + 1)
    let score = 0
    for (const [count, n] of freq) score = Math.max(score, n * 100 + count)
    if (score > bestScore) {
      bestScore = score
      best = d
    }
  }
  return best
}

function countOutsideQuotes(line: string, d: string): number {
  let inQuotes = false
  let n = 0
  for (const ch of line) {
    if (ch === '"') inQuotes = !inQuotes
    else if (ch === d && !inQuotes) n++
  }
  return n
}

/**
 * Split CSV text into rows of cells (RFC 4180: quoted fields may hold the
 * delimiter, line breaks and doubled quotes). Cells are trimmed; blank lines
 * are dropped.
 */
export function parseCsv(text: string, delimiter: string = detectDelimiter(text)): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let inQuotes = false

  const endCell = () => {
    row.push(cell.trim())
    cell = ''
  }
  const endRow = () => {
    endCell()
    if (row.some((c) => c !== '')) rows.push(row)
    row = []
  }

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        cell += ch
      }
      continue
    }
    if (ch === '"' && cell.trim() === '') {
      cell = ''
      inQuotes = true
    } else if (ch === delimiter) {
      endCell()
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      endRow()
    } else {
      cell += ch
    }
  }
  if (cell !== '' || row.length > 0) endRow()
  return rows
}
