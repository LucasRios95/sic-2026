import { formatMoney, formatPercent, formatQuantidade } from '@/lib/format';

import type { ReportColumn, Row } from './reportCatalog';

export type CellValue = string | number | null | undefined;

const NUMERIC_FORMATS = new Set(['integer', 'money', 'quantity', 'percent']);

export function isNumeric(column: ReportColumn): boolean {
  return column.format !== undefined && NUMERIC_FORMATS.has(column.format);
}

export function isEmpty(value: CellValue): boolean {
  return value === null || value === undefined || value === '';
}

export function formatDocumento(value: string): string {
  const digits = value.replace(/\D/g, '');
  if (digits.length === 14) {
    return digits.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
  }
  if (digits.length === 11) {
    return digits.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
  }
  return value;
}

/** Texto da célula na tela (e na impressão). */
export function formatCell(column: ReportColumn, value: CellValue): string {
  if (isEmpty(value)) return '—';
  const raw = String(value);
  switch (column.format) {
    case 'money':
      return formatMoney(value);
    case 'quantity':
      return formatQuantidade(value);
    case 'percent':
      return formatPercent(value);
    case 'integer':
      return Number(value).toLocaleString('pt-BR');
    case 'document':
      return formatDocumento(raw);
    case 'badge':
      return column.labels?.[raw] ?? raw;
    default:
      return raw;
  }
}

/** "DD/MM/AAAA" → "AAAA-MM-DD" para ordenar por data. */
function dateKey(value: string): string {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(value);
  return match ? `${match[3]}-${match[2]}-${match[1]}` : value;
}

/** Comparador da ordenação por coluna; vazios vão sempre para o fim. */
export function compareRows(column: ReportColumn, direction: 'asc' | 'desc') {
  const sign = direction === 'asc' ? 1 : -1;
  return (a: Row, b: Row): number => {
    const va = a[column.key];
    const vb = b[column.key];
    if (isEmpty(va) && isEmpty(vb)) return 0;
    if (isEmpty(va)) return 1;
    if (isEmpty(vb)) return -1;
    if (isNumeric(column)) return (Number(va) - Number(vb)) * sign;
    if (column.format === 'date') return dateKey(String(va)).localeCompare(dateKey(String(vb))) * sign;
    const ta = column.format === 'badge' ? formatCell(column, va) : String(va);
    const tb = column.format === 'badge' ? formatCell(column, vb) : String(vb);
    return ta.localeCompare(tb, 'pt-BR', { numeric: true, sensitivity: 'base' }) * sign;
  };
}

/** Minúsculas e sem acento: o filtro acha "vinho" em "VINHO" e "acucar" em "AÇÚCAR". */
export function normalize(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
}

/** Soma decimal sem erro de ponto flutuante (em centavos/décimos de milésimo). */
export function sumColumn(rows: Row[], key: string, casas = 2): number {
  const escala = 10 ** casas;
  return rows.reduce((acc, row) => acc + Math.round(Number(row[key] ?? 0) * escala), 0) / escala;
}

// ---------------------------------------------------------------------------
// CSV (Excel pt-BR)
// ---------------------------------------------------------------------------

function csvCell(column: ReportColumn, value: CellValue): string {
  if (isEmpty(value)) return '';
  const raw = String(value);
  let text: string;
  if (isNumeric(column)) {
    // Número puro com vírgula decimal: o Excel pt-BR lê como número.
    text = raw.replace('.', ',');
  } else if ((column.format === 'code' || column.format === 'mono' || column.format === 'document') && /^\d{6,}$/.test(raw)) {
    // EAN, DUN, CNPJ: como texto, senão o Excel corta zeros ou vira 7,89782E+12.
    text = `="${raw}"`;
  } else {
    text = column.format === 'badge' ? formatCell(column, value) : raw;
  }
  return /[;\n"]/.test(text) && !text.startsWith('="') ? `"${text.replace(/"/g, '""')}"` : text;
}

/** CSV das linhas filtradas, com os rótulos das colunas — o que está na tela. */
export function toCsv(todas: ReportColumn[], rows: Row[]): string {
  // Botões (arquivos) não vão para a planilha.
  const columns = todas.filter((column) => column.format !== 'files');
  const header = columns.map((column) => column.label).join(';');
  const lines = rows.map((row) => columns.map((column) => csvCell(column, row[column.key])).join(';'));
  // BOM: o Excel abre UTF-8 com acento certo.
  return `﻿${[header, ...lines].join('\r\n')}\r\n`;
}

export function downloadCsv(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8' });
  const href = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = href;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(href);
}

export function labelize(value: string): string {
  return value
    .replace(/([A-Z])/g, ' $1')
    .replace(/^./, (char) => char.toUpperCase())
    .trim();
}
