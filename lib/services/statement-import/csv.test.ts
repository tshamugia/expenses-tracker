import { describe, expect, it } from 'vitest'
import { decodeText, detectDelimiter, parseCsv } from './csv'

const enc = (s: string) => new TextEncoder().encode(s)

describe('decodeText', () => {
  it('strips a UTF-8 BOM and keeps Georgian text', () => {
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...enc('თარიღი,თანხა')])
    expect(decodeText(bytes)).toBe('თარიღი,თანხა')
  })

  it('reads UTF-16LE with a BOM', () => {
    const body = Buffer.from('Date;Amount', 'utf16le')
    expect(decodeText(new Uint8Array([0xff, 0xfe, ...body]))).toBe('Date;Amount')
  })

  it('falls back to Windows-1251 for bytes that are not UTF-8', () => {
    // "Дата" in Windows-1251
    expect(decodeText(new Uint8Array([0xc4, 0xe0, 0xf2, 0xe0]))).toBe('Дата')
  })
})

describe('detectDelimiter', () => {
  it('picks comma, semicolon or tab by consistency', () => {
    expect(detectDelimiter('a,b,c\n1,2,3')).toBe(',')
    expect(detectDelimiter('a;b;c\n1,5;2,5;3')).toBe(';')
    expect(detectDelimiter('a\tb\tc\n1\t2\t3')).toBe('\t')
  })

  it('ignores delimiters inside quotes', () => {
    expect(detectDelimiter('"x,y,z";b\n"1,2,3";2')).toBe(';')
  })
})

describe('parseCsv', () => {
  it('handles quotes, doubled quotes, embedded delimiters and line breaks', () => {
    const rows = parseCsv('a,b\n"SHOP, TBILISI","say ""hi""\nthere"\r\n1,2\n\n', ',')
    expect(rows).toEqual([
      ['a', 'b'],
      ['SHOP, TBILISI', 'say "hi"\nthere'],
      ['1', '2'],
    ])
  })

  it('trims cells and drops blank lines; last line without a newline is kept', () => {
    expect(parseCsv(' a ; b \n\n;\n1;2', ';')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ])
  })
})
