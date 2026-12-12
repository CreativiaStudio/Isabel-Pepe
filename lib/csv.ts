/**
 * Escapes a single CSV cell value to prevent both malformed CSV structure
 * and Spreadsheet Formula Injection (Excel / LibreOffice / Google Sheets DDE).
 */
export function escapeCsvCell(value: unknown): string {
  const raw = value == null ? '' : String(value);
  // Neutralize formula triggers (=, +, -, @, tab, CR) even with leading whitespace
  const safe = /^[\s]*[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

/**
 * Triggers a safe client-side CSV download using Blob + ObjectURL (never data: URIs).
 */
export function downloadCsvFile(filename: string, headers: string[], rows: unknown[][]): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((row) => row.map(escapeCsvCell).join(',')),
  ];
  const csvContent = '\uFEFF' + lines.join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
