/**
 * CSV for spreadsheets. Cells a spreadsheet would run as a formula (they
 * start with = + - @, a tab or a carriage return) get a leading `'`, so a
 * student named `=HYPERLINK(...)` stays text when the creator opens the
 * export. Then the usual quoting for commas, quotes and line breaks.
 */

const FORMULA_START = /^[=+\-@\t\r]/

export function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return ''
  let s = String(value)
  if (typeof value === 'string' && FORMULA_START.test(s)) s = `'${s}`
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function toCsv(rows: ReadonlyArray<ReadonlyArray<string | number | null | undefined>>): string {
  return rows.map((row) => row.map(csvCell).join(',')).join('\r\n')
}
