/**
 * Neutralize spreadsheet formula injection in CSV and XLSX exports.
 * Cells starting with =, +, -, @, tab, or CR are prefixed with a single quote.
 */
export function escapeSpreadsheetCell(value: unknown): string {
  if (value === null || value === undefined) return ''
  const str = String(value)
  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}`
  }
  return str
}

export function escapeCsvField(value: unknown): string {
  const safe = escapeSpreadsheetCell(value)
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`
  }
  return safe
}

export function sanitizePlainText(value: string): string {
  return value.replace(/\0/g, '').trim()
}

