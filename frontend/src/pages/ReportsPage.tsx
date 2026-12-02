import { useQuery } from '@tanstack/react-query';
import { BarChart3, Download, Loader2, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';

import {
  downloadReportCsv,
  getReport,
  type ReportType,
} from '@/features/reports/reports-api';
import { formatMoney, formatPercent, formatQuantidade } from '@/lib/format';
import { PageContainer } from '@/shared/components/PageContainer';
import { PageHeader } from '@/shared/components/PageHeader';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Card } from '@/shared/components/ui/Card';
import { Input } from '@/shared/components/ui/Input';
import { Label } from '@/shared/components/ui/Label';

const REPORTS: Array<{ type: ReportType; label: string; description: string }> = [
  {
    type: 'vendas-produto',
    label: 'Vendas por produto',
    description: 'Quantidade e valor vendidos de cada produto no período.',
  },
  {
    type: 'faturamento',
    label: 'Faturamento',
    description: 'Vendas autorizadas por cliente e CFOP.',
  },
  {
    type: 'apuracao',
    label: 'Apuração',
    description: 'Totais de ICMS, ST, IPI, PIS, COFINS, IBS, CBS e IS.',
  },
  {
    type: 'entradas',
    label: 'Entradas',
    description: 'Documentos recebidos por fornecedor e status.',
  },
  {
    type: 'rankings',
    label: 'Rankings',
    description: 'Produtos e clientes por valor no período.',
  },
];

type ColumnFormat = 'text' | 'integer' | 'money' | 'quantity' | 'percent';

interface ReportColumn {
  key: string;
  label: string;
  format?: ColumnFormat;
}

/**
 * Colunas com ordem, rótulo e formato fixos. Relatório sem entrada aqui cai no modo
 * genérico (cabeçalhos derivados das chaves das linhas).
 */
const COLUMNS: Partial<Record<ReportType, ReportColumn[]>> = {
  'vendas-produto': [
    { key: 'posicao', label: '#', format: 'integer' },
    { key: 'codigo', label: 'Código' },
    { key: 'descricao', label: 'Descrição' },
    { key: 'ncm', label: 'NCM' },
    { key: 'unidade', label: 'Un.' },
    { key: 'notas', label: 'Notas', format: 'integer' },
    { key: 'quantidade', label: 'Quantidade', format: 'quantity' },
    { key: 'precoMedio', label: 'Preço médio', format: 'money' },
    { key: 'valorBruto', label: 'Valor bruto', format: 'money' },
    { key: 'descontos', label: 'Descontos', format: 'money' },
    { key: 'valorLiquido', label: 'Valor líquido', format: 'money' },
    { key: 'participacao', label: '% do total', format: 'percent' },
    { key: 'ultimaVenda', label: 'Última venda' },
  ],
};

const TOTAL_LABELS: Record<string, string> = {
  produtos: 'Produtos vendidos',
  notas: 'Notas de venda',
  clientes: 'Clientes',
  valorBruto: 'Valor bruto',
  descontos: 'Descontos',
  valorLiquido: 'Valor líquido',
};

const REPORT_NOTES: Partial<Record<ReportType, string>> = {
  'vendas-produto':
    'NF-e autorizadas de saída, finalidade normal e CFOP de venda. Bonificações, remessas, ' +
    'transferências e devoluções não entram. Produto vendido em unidades diferentes aparece ' +
    'em uma linha por unidade.',
};

export function ReportsPage(): React.ReactElement {
  const [type, setType] = useState<ReportType>('vendas-produto');
  const [fromDate, setFromDate] = useState(firstDayOfYear());
  const [toDate, setToDate] = useState(lastDayOfYear());
  const [search, setSearch] = useState('');

  const from = useMemo(() => new Date(`${fromDate}T00:00:00`).toISOString(), [fromDate]);
  const to = useMemo(() => new Date(`${toDate}T23:59:59`).toISOString(), [toDate]);

  const query = useQuery({
    queryKey: ['report', type, from, to],
    queryFn: () => getReport({ type, from, to }),
  });

  const rows = useMemo(() => query.data?.rows ?? [], [query.data]);
  const columns = useMemo<ReportColumn[]>(
    () =>
      COLUMNS[type] ??
      Array.from(new Set(rows.flatMap((row) => Object.keys(row)))).map((key) => ({
        key,
        label: labelize(key),
      })),
    [type, rows],
  );
  const visibleRows = useMemo(() => {
    const term = normalize(search.trim());
    if (!term) return rows;
    return rows.filter((row) =>
      Object.values(row).some((value) => value !== null && normalize(String(value)).includes(term)),
    );
  }, [rows, search]);

  async function handleCsv(): Promise<void> {
    try {
      await downloadReportCsv({ type, from, to });
    } catch {
      toast.error('Falha ao exportar CSV.');
    }
  }

  return (
    <PageContainer maxWidth="wide">
      <PageHeader
        title="Relatórios"
        description="Consultas fiscais e comerciais por período, usando os documentos já gravados no sistema."
        actions={
          <Button variant="outline" onClick={() => void handleCsv()} disabled={rows.length === 0}>
            <Download className="h-4 w-4" />
            Exportar CSV
          </Button>
        }
      />

      <Card className="border-0 p-4">
        <div className="grid gap-4 lg:grid-cols-[1fr_auto] lg:items-end">
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-5">
            {REPORTS.map((report) => (
              <button
                key={report.type}
                type="button"
                onClick={() => setType(report.type)}
                className={`rounded-md border p-3 text-left transition-colors ${
                  type === report.type
                    ? 'border-primary bg-primary-soft text-foreground'
                    : 'border-border hover:bg-muted'
                }`}
              >
                <span className="flex items-center gap-2 text-sm font-semibold">
                  <BarChart3 className="h-4 w-4" />
                  {report.label}
                </span>
                <span className="mt-1 block text-xs text-muted-foreground">
                  {report.description}
                </span>
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs">De</Label>
              <Input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Até</Label>
              <Input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
            </div>
          </div>
        </div>
      </Card>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {Object.entries(query.data?.totals ?? {}).map(([key, value]) => (
          <Card key={key} className="border-0 p-4">
            <p className="text-xs font-medium uppercase text-muted-foreground">
              {TOTAL_LABELS[key] ?? labelize(key)}
            </p>
            <p className="mt-1 font-display text-2xl font-bold text-foreground">
              {formatValue(key, value)}
            </p>
          </Card>
        ))}
      </div>

      <Card className="border-0 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
          <div>
            <h2 className="text-sm font-semibold text-foreground">
              {REPORTS.find((report) => report.type === type)?.label}
            </h2>
            <p className="text-xs text-muted-foreground">
              {visibleRows.length === rows.length
                ? `${rows.length} linha(s)`
                : `${visibleRows.length} de ${rows.length} linha(s)`}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative w-64">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                placeholder="Filtrar linhas..."
                className="pl-10"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <Badge className="bg-muted text-muted-foreground">
              {new Date(from).toLocaleDateString('pt-BR')} a{' '}
              {new Date(to).toLocaleDateString('pt-BR')}
            </Badge>
          </div>
        </div>
        {REPORT_NOTES[type] && (
          <p className="border-b border-border px-4 py-2 text-xs text-muted-foreground">
            {REPORT_NOTES[type]}
          </p>
        )}

        {query.isLoading ? (
          <div className="flex items-center justify-center gap-2 p-10 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            Carregando relatório...
          </div>
        ) : visibleRows.length === 0 ? (
          <div className="p-10 text-center text-sm text-muted-foreground">
            {rows.length === 0
              ? 'Nenhum dado encontrado para o período.'
              : 'Nenhuma linha corresponde ao filtro.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/50">
                <tr>
                  {columns.map((column) => (
                    <th
                      key={column.key}
                      className={`whitespace-nowrap px-4 py-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground ${
                        isNumeric(column) ? 'text-right' : 'text-left'
                      }`}
                    >
                      {column.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {visibleRows.map((row, index) => (
                  <tr key={index} className="hover:bg-muted/30">
                    {columns.map((column) => (
                      <td
                        key={column.key}
                        className={`px-4 py-3 text-foreground ${
                          isNumeric(column) ? 'whitespace-nowrap text-right tabular-nums' : ''
                        }`}
                      >
                        {renderCell(column, row[column.key])}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </PageContainer>
  );
}

/** Período padrão: o ano corrente inteiro (01/01 a 31/12). */
function firstDayOfYear(): string {
  return `${new Date().getFullYear()}-01-01`;
}

function lastDayOfYear(): string {
  return `${new Date().getFullYear()}-12-31`;
}

/** Minúsculas e sem acento, para o filtro achar "vinho" em "VINHO" e "acucar" em "AÇÚCAR". */
function normalize(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function isNumeric(column: ReportColumn): boolean {
  return column.format !== undefined && column.format !== 'text';
}

function renderCell(column: ReportColumn, value: string | number | null | undefined): string {
  if (!column.format) return formatValue(column.key, value);
  if (value === null || value === undefined || value === '') return '-';
  switch (column.format) {
    case 'money':
      return formatMoney(value, String(value));
    case 'quantity':
      return formatQuantidade(value, String(value));
    case 'percent':
      return formatPercent(value, String(value));
    case 'integer':
    case 'text':
      return String(value);
  }
}

function labelize(value: string): string {
  return value
    .replace(/([A-Z])/g, ' $1')
    .replace(/^./, (char) => char.toUpperCase())
    .trim();
}

function formatValue(key: string, value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '-';
  const asNumber = Number(value);
  if (Number.isNaN(asNumber)) return String(value);

  if (/participacao|aliquota|percentual/i.test(key)) return formatPercent(value, String(value));
  if (/valor|base|total/i.test(key)) return formatMoney(value, String(value));
  // Quantidades/pesos também são numéricos e precisam de vírgula decimal.
  if (/quantidade|qtd|peso/i.test(key)) return formatQuantidade(value, String(value));
  return String(value);
}
