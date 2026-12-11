export interface LedgerExportRow {
  name: string;
  amount: number;
}

export function downloadLedgerCsv(filename: string, nameHeader: string, amountHeader: string, rows: LedgerExportRow[]): void {
  const lines = [
    `${csvCell(nameHeader)},${csvCell(amountHeader)}`,
    ...rows.map((row) => `${csvCell(row.name)},${row.amount.toFixed(2)}`),
  ];
  saveFile(new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }), filename);
}

export function downloadLedgerPdf(
  filename: string,
  title: string,
  nameHeader: string,
  amountHeader: string,
  rows: LedgerExportRow[],
): void {
  const pageWidth = 595;
  const pageHeight = 842;
  const margin = 48;
  const pages: string[][] = [];
  let commands: string[] = [];
  let y = 0;

  const write = (value: string, x: number, size: number) => {
    commands.push(`BT /F1 ${size} Tf ${x} ${y} Td (${escapePdf(value)}) Tj ET`);
  };
  const startPage = () => {
    commands = [];
    y = pageHeight - margin;
    write(title, margin, 16);
    y -= 28;
    write(nameHeader, margin, 11);
    write(amountHeader, pageWidth - margin - 90, 11);
    y -= 10;
    commands.push(`${margin} ${y} m ${pageWidth - margin} ${y} l S`);
    y -= 22;
  };

  startPage();
  for (const row of rows) {
    if (y < margin) {
      pages.push(commands);
      startPage();
    }
    write(row.name, margin, 11);
    write(formatAmount(row.amount), pageWidth - margin - 90, 11);
    y -= 18;
  }
  pages.push(commands);
  saveFile(new Blob([buildPdf(pages, pageWidth, pageHeight)], { type: 'application/pdf' }), filename);
}

export interface LedgerDetailExportRow {
  date: string;
  type: string;
  reference: string;
  debit: number;
  credit: number;
  balance: number;
}

export function downloadLedgerDetailCsv(
  filename: string,
  referenceHeader: string,
  rows: LedgerDetailExportRow[],
): void {
  const lines = [
    ['Date', 'Type', referenceHeader, 'Debit', 'Credit', 'Balance'].map(csvCell).join(','),
    ...rows.map((row) =>
      [row.date, row.type, row.reference, row.debit.toFixed(2), row.credit.toFixed(2), row.balance.toFixed(2)]
        .map(csvCell)
        .join(','),
    ),
  ];
  saveFile(new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }), filename);
}

export function downloadLedgerDetailPdf(
  filename: string,
  title: string,
  subtitle: string,
  referenceHeader: string,
  rows: LedgerDetailExportRow[],
): void {
  const pageWidth = 842;
  const pageHeight = 595;
  const margin = 40;
  const columns = [margin, 125, 230, 430, 545, 660];
  const headers = ['Date', 'Type', referenceHeader, 'Debit', 'Credit', 'Balance'];
  const pages: string[][] = [];
  let commands: string[] = [];
  let y = 0;

  const write = (value: string, x: number, size: number) => {
    commands.push(`BT /F1 ${size} Tf ${x} ${y} Td (${escapePdf(value)}) Tj ET`);
  };
  const header = () => {
    commands = [];
    y = pageHeight - margin;
    write(title, margin, 16);
    y -= 22;
    write(subtitle, margin, 11);
    y -= 24;
    headers.forEach((label, index) => write(label, columns[index], 10));
    y -= 8;
    commands.push(`${margin} ${y} m ${pageWidth - margin} ${y} l S`);
    y -= 18;
  };

  header();
  for (const row of rows) {
    if (y < margin) {
      pages.push(commands);
      header();
    }
    const values = [
      row.date,
      row.type,
      row.reference,
      formatAmount(row.debit),
      formatAmount(row.credit),
      formatAmount(row.balance),
    ];
    values.forEach((value, index) => write(value, columns[index], 10));
    y -= 16;
  }
  pages.push(commands);
  saveFile(new Blob([buildPdf(pages, pageWidth, pageHeight)], { type: 'application/pdf' }), filename);
}

function formatAmount(amount: number): string {
  return amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function csvCell(value: string): string {
  const text = value.replaceAll('"', '""');
  return /[",\r\n]/.test(text) ? `"${text}"` : text;
}

function escapePdf(value: string): string {
  return [...value]
    .map((char) => (char.charCodeAt(0) > 255 ? '?' : char))
    .join('')
    .replaceAll('\\', '\\\\')
    .replaceAll('(', '\\(')
    .replaceAll(')', '\\)');
}

function buildPdf(pages: string[][], pageWidth: number, pageHeight: number): string {
  const objects: string[] = [];
  const pageIds: number[] = [];
  let nextId = 3;
  const fontId = 3 + pages.length * 2;
  for (const commands of pages) {
    const contentId = nextId++;
    const pageId = nextId++;
    pageIds.push(pageId);
    const stream = commands.join('\n');
    objects.push(`${contentId} 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}\nendstream\nendobj\n`);
    objects.push(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Contents ${contentId} 0 R /Resources << /Font << /F1 ${fontId} 0 R >> >> >>\nendobj\n`,
    );
  }
  const kids = pageIds.map((id) => `${id} 0 R`).join(' ');
  const all = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    `2 0 obj\n<< /Type /Pages /Kids [${kids}] /Count ${pageIds.length} >>\nendobj\n`,
    ...objects,
    `${fontId} 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const object of all) {
    offsets.push(pdf.length);
    pdf += object;
  }
  const xref = pdf.length;
  pdf += `xref\n0 ${all.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let index = 1; index < offsets.length; index += 1) {
    pdf += `${String(offsets[index]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${all.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return pdf;
}

function saveFile(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
