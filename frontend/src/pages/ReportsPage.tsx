import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BarChart3,
  Boxes,
  Download,
  Link2,
  Loader2,
  type LucideIcon,
  Search,
  ShoppingCart,
  TrendingUp,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';

import {
  downloadReportCsv,
  getReport,
  type ReportType,
} from '@/features/reports/reports-api';
import {
  type ItemFornecedor,
  VincularProdutoDialog,
} from '@/features/reports/VincularProdutoDialog';
import { formatMoney, formatPercent, formatQuantidade } from '@/lib/format';
import { PageContainer } from '@/shared/components/PageContainer';
import { PageHeader } from '@/shared/components/PageHeader';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Card } from '@/shared/components/ui/Card';
import { Input } from '@/shared/components/ui/Input';
import { Label } from '@/shared/components/ui/Label';

type ReportGroup = 'vendas' | 'compras' | 'estoque' | 'fiscal';

const GROUPS: Array<{ key: ReportGroup; label: string; icon: LucideIcon }> = [
  { key: 'vendas', label: 'Vendas', icon: TrendingUp },
  { key: 'compras', label: 'Compras', icon: ShoppingCart },
  { key: 'estoque', label: 'Estoque', icon: Boxes },
  { key: 'fiscal', label: 'Fiscal e gerencial', icon: BarChart3 },
];

const REPORTS: Array<{
  type: ReportType;
  group: ReportGroup;
  label: string;
  description: string;
}> = [
  {
    type: 'vendas-produto',
    group: 'vendas',
    label: 'Por produto',
    description: 'Quantidade, preço médio e valor vendidos de cada produto.',
  },
  {
    type: 'vendas-nota',
    group: 'vendas',
    label: 'Por nota',
    description: 'Cada NF-e de venda com seus tributos e total.',
  },
  {
    type: 'vendas-cliente',
    group: 'vendas',
    label: 'Por cliente',
    description: 'Total vendido a cada cliente no período.',
  },
  {
    type: 'compras-nota',
    group: 'compras',
    label: 'Por nota',
    description: 'Cada NF-e de compra recebida com seus tributos e total.',
  },
  {
    type: 'compras-fornecedor',
    group: 'compras',
    label: 'Por fornecedor',
    description: 'Total comprado de cada fornecedor no período.',
  },
  {
    type: 'compras-produto',
    group: 'compras',
    label: 'Por produto',
    description: 'Quantidade, preço médio e custo de cada item comprado.',
  },
  {
    type: 'estoque',
    group: 'estoque',
    label: 'Movimento por produto',
    description: 'Compras, saídas, produção e consumo pela ficha técnica, com o saldo do período.',
  },
  {
    type: 'notas-emitidas',
    group: 'fiscal',
    label: 'Notas emitidas',
    description: 'Todas as NF-e autorizadas, com os totais e tributos de cada uma.',
  },
  {
    type: 'apuracao',
    group: 'fiscal',
    label: 'Apuração',
    description: 'Totais de ICMS, ST, IPI, PIS, COFINS, IBS, CBS e IS.',
  },
  {
    type: 'faturamento',
    group: 'fiscal',
    label: 'Faturamento',
    description: 'NF-e autorizadas por cliente e CFOP.',
  },
  {
    type: 'entradas',
    group: 'fiscal',
    label: 'Documentos recebidos',
    description: 'DF-e recebidos por emitente e situação.',
  },
  {
    type: 'rankings',
    group: 'fiscal',
    label: 'Rankings',
    description: 'Produtos e clientes por valor no período.',
  },
];

/** `link`: botão que abre o vínculo do item do fornecedor com o produto do cadastro. */
type ColumnFormat = 'text' | 'integer' | 'money' | 'quantity' | 'percent' | 'document' | 'link';

interface ReportColumn {
  key: string;
  label: string;
  format?: ColumnFormat;
}

const TRIBUTOS_NOTA: ReportColumn[] = [
  { key: 'baseIcms', label: 'Base ICMS', format: 'money' },
  { key: 'valorIcms', label: 'ICMS', format: 'money' },
  { key: 'valorIcmsSt', label: 'ICMS-ST', format: 'money' },
  { key: 'valorIpi', label: 'IPI', format: 'money' },
  { key: 'valorPis', label: 'PIS', format: 'money' },
  { key: 'valorCofins', label: 'COFINS', format: 'money' },
];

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
    { key: 'valorIcmsSt', label: 'ICMS-ST', format: 'money' },
    { key: 'valorIpi', label: 'IPI', format: 'money' },
    { key: 'totalNota', label: 'Total NF-e', format: 'money' },
    { key: 'participacao', label: '% do total', format: 'percent' },
    { key: 'ultimaVenda', label: 'Última venda' },
  ],
  'vendas-nota': [
    { key: 'numero', label: 'Nº' },
    { key: 'serie', label: 'Série' },
    { key: 'data', label: 'Emissão' },
    { key: 'cliente', label: 'Cliente' },
    { key: 'cnpjCpf', label: 'CNPJ/CPF', format: 'document' },
    { key: 'uf', label: 'UF' },
    { key: 'cfops', label: 'CFOP' },
    ...TRIBUTOS_NOTA,
    { key: 'valorIbs', label: 'IBS', format: 'money' },
    { key: 'valorCbs', label: 'CBS', format: 'money' },
    { key: 'valorProdutos', label: 'Produtos', format: 'money' },
    { key: 'descontos', label: 'Descontos', format: 'money' },
    { key: 'totalNota', label: 'Total NF-e', format: 'money' },
  ],
  'vendas-cliente': [
    { key: 'posicao', label: '#', format: 'integer' },
    { key: 'cliente', label: 'Cliente' },
    { key: 'cnpjCpf', label: 'CNPJ/CPF', format: 'document' },
    { key: 'uf', label: 'UF' },
    { key: 'notas', label: 'Notas', format: 'integer' },
    { key: 'valorProdutos', label: 'Produtos', format: 'money' },
    { key: 'descontos', label: 'Descontos', format: 'money' },
    { key: 'valorLiquido', label: 'Valor líquido', format: 'money' },
    { key: 'valorIcmsSt', label: 'ICMS-ST', format: 'money' },
    { key: 'valorIpi', label: 'IPI', format: 'money' },
    { key: 'totalNota', label: 'Total NF-e', format: 'money' },
    { key: 'participacao', label: '% do total', format: 'percent' },
    { key: 'ultimaVenda', label: 'Última venda' },
  ],
  'notas-emitidas': [
    { key: 'numero', label: 'Nº' },
    { key: 'serie', label: 'Série' },
    { key: 'data', label: 'Emissão' },
    { key: 'tipo', label: 'Tipo' },
    { key: 'natureza', label: 'Natureza da operação' },
    { key: 'cfops', label: 'CFOP' },
    { key: 'destinatario', label: 'Destinatário' },
    { key: 'cnpjCpf', label: 'CNPJ/CPF', format: 'document' },
    ...TRIBUTOS_NOTA,
    { key: 'valorIbs', label: 'IBS', format: 'money' },
    { key: 'valorCbs', label: 'CBS', format: 'money' },
    { key: 'valorProdutos', label: 'Produtos', format: 'money' },
    { key: 'valorTotal', label: 'Total NF-e', format: 'money' },
  ],
  'compras-nota': [
    { key: 'numero', label: 'Nº' },
    { key: 'serie', label: 'Série' },
    { key: 'data', label: 'Emissão' },
    { key: 'fornecedor', label: 'Fornecedor' },
    { key: 'cnpj', label: 'CNPJ/CPF', format: 'document' },
    { key: 'uf', label: 'UF' },
    { key: 'cfops', label: 'CFOP' },
    ...TRIBUTOS_NOTA,
    { key: 'valorFrete', label: 'Frete', format: 'money' },
    { key: 'valorDesconto', label: 'Desconto', format: 'money' },
    { key: 'valorProdutos', label: 'Produtos', format: 'money' },
    { key: 'valorTotal', label: 'Total NF-e', format: 'money' },
    { key: 'xml', label: 'XML' },
  ],
  'compras-fornecedor': [
    { key: 'posicao', label: '#', format: 'integer' },
    { key: 'fornecedor', label: 'Fornecedor' },
    { key: 'cnpj', label: 'CNPJ/CPF', format: 'document' },
    { key: 'uf', label: 'UF' },
    { key: 'notas', label: 'Notas', format: 'integer' },
    { key: 'valorTotal', label: 'Valor comprado', format: 'money' },
    { key: 'participacao', label: '% do total', format: 'percent' },
    { key: 'ultimaCompra', label: 'Última compra' },
  ],
  'compras-produto': [
    { key: 'posicao', label: '#', format: 'integer' },
    { key: 'fornecedor', label: 'Fornecedor' },
    { key: 'codigo', label: 'Cód. fornecedor' },
    { key: 'descricao', label: 'Descrição' },
    { key: 'ncm', label: 'NCM' },
    { key: 'unidade', label: 'Un.' },
    { key: 'produto', label: 'Produto do cadastro', format: 'link' },
    { key: 'notas', label: 'Notas', format: 'integer' },
    { key: 'quantidade', label: 'Quantidade', format: 'quantity' },
    { key: 'quantidadeConvertida', label: 'Qtd. no cadastro', format: 'quantity' },
    { key: 'unidadeCadastro', label: 'Un. cadastro' },
    { key: 'precoMedio', label: 'Preço médio', format: 'money' },
    { key: 'valorProdutos', label: 'Produtos', format: 'money' },
    { key: 'descontos', label: 'Descontos', format: 'money' },
    { key: 'valorIcmsSt', label: 'ICMS-ST', format: 'money' },
    { key: 'valorIpi', label: 'IPI', format: 'money' },
    { key: 'valorFrete', label: 'Frete', format: 'money' },
    { key: 'custoTotal', label: 'Custo total', format: 'money' },
    { key: 'participacao', label: '% do total', format: 'percent' },
    { key: 'ultimaCompra', label: 'Última compra' },
  ],
  estoque: [
    { key: 'codigo', label: 'Código' },
    { key: 'descricao', label: 'Descrição' },
    { key: 'unidade', label: 'Un.' },
    { key: 'tipo', label: 'Origem' },
    { key: 'comprado', label: 'Comprado', format: 'quantity' },
    { key: 'outrasEntradas', label: 'Outras entradas', format: 'quantity' },
    { key: 'produzido', label: 'Produzido', format: 'quantity' },
    { key: 'saidas', label: 'Saídas', format: 'quantity' },
    { key: 'consumido', label: 'Consumido', format: 'quantity' },
    { key: 'saldo', label: 'Saldo do período', format: 'quantity' },
    { key: 'custoCompras', label: 'Custo das compras', format: 'money' },
    { key: 'custoMedio', label: 'Custo médio', format: 'money' },
  ],
};

const TOTAL_LABELS: Record<string, string> = {
  produtos: 'Produtos',
  notas: 'Notas',
  clientes: 'Clientes',
  fornecedores: 'Fornecedores',
  semXml: 'Notas sem XML completo',
  valorBruto: 'Valor bruto',
  descontos: 'Descontos',
  valorLiquido: 'Valor líquido',
  baseIcms: 'Base ICMS',
  valorIcms: 'ICMS',
  valorIcmsSt: 'ICMS-ST',
  valorIpi: 'IPI',
  valorPis: 'PIS',
  valorCofins: 'COFINS',
  valorProdutos: 'Produtos',
  valorTotal: 'Total NF-e',
  totalNota: 'Total NF-e',
  custoTotal: 'Custo total',
  semVinculo: 'Itens sem vínculo',
  notasCompra: 'Notas de compra',
  comprasSemVinculo: 'Itens de compra sem vínculo',
  unidadeDiferente: 'Produtos com unidade diferente',
  custoCompras: 'Custo das compras',
};

/** Rótulos de totais que mudam conforme o relatório. */
const REPORT_TOTAL_LABELS: Partial<Record<ReportType, Record<string, string>>> = {
  'vendas-produto': { produtos: 'Produtos vendidos', notas: 'Notas de venda' },
  'vendas-nota': { notas: 'Notas de venda' },
  'vendas-cliente': { notas: 'Notas de venda' },
  'notas-emitidas': { notas: 'Notas emitidas' },
  'compras-nota': { notas: 'Notas de compra' },
  'compras-fornecedor': { notas: 'Notas de compra', valorTotal: 'Valor comprado' },
  estoque: { produtos: 'Produtos movimentados', semXml: 'Notas de compra sem XML' },
  'compras-produto': {
    produtos: 'Itens comprados',
    notas: 'Notas com XML',
    semXml: 'Notas fora (sem XML)',
  },
};

const TOTAL_NFE_NOTA =
  'Total NF-e = produtos − desconto + ICMS-ST + IPI + frete, seguro e outras despesas do item.';

const CRITERIO_VENDA =
  'NF-e autorizadas de saída, finalidade normal e CFOP de venda. Bonificações, remessas, ' +
  'transferências e devoluções não entram.';

const CRITERIO_COMPRA =
  'NF-e (modelo 55) recebidas contra o CNPJ da empresa, fora as devolvidas e as manifestadas ' +
  'como desconhecidas ou operação não realizada.';

const REPORT_NOTES: Partial<Record<ReportType, string>> = {
  estoque:
    'Comprado: itens das NF-e de compra (com XML completo) vinculados ao produto, convertidos ' +
    'pelo fator do vínculo — vincule em Compras › Por produto. Saídas e outras entradas: NF-e ' +
    'emitidas pela empresa (fora simples faturamento e serviço). Produto com ficha técnica é ' +
    'considerado produzido na saída e consome os componentes da ficha. Saldo do período = ' +
    'comprado + outras entradas + produzido − saídas − consumido. Quantidades das notas ' +
    'emitidas valem na unidade do cadastro do produto.',
  'vendas-produto':
    `${CRITERIO_VENDA} Produto vendido em unidades diferentes aparece em uma linha por ` +
    `unidade. ${TOTAL_NFE_NOTA}`,
  'vendas-nota':
    `${CRITERIO_VENDA} Numa nota que mistura venda e bonificação, só os itens de venda ` +
    `entram nos valores. ${TOTAL_NFE_NOTA}`,
  'vendas-cliente': `${CRITERIO_VENDA} ${TOTAL_NFE_NOTA}`,
  'notas-emitidas':
    'Todas as NF-e autorizadas emitidas pela empresa — vendas, remessas, bonificações, ' +
    'devoluções e notas de entrada — com os totais do cabeçalho da nota. Canceladas e ' +
    'denegadas não entram.',
  'compras-nota':
    `${CRITERIO_COMPRA} Os tributos vêm do XML completo; nota só com o resumo da SEFAZ ` +
    '("Só resumo") entra apenas pelo valor total — manifeste a ciência para baixar o XML. ' +
    'O CFOP é o informado pelo fornecedor.',
  'compras-fornecedor': `${CRITERIO_COMPRA} Usa o valor total de cada nota, então conta também as que ainda não têm XML completo.`,
  'compras-produto':
    `${CRITERIO_COMPRA} Só notas com XML completo. O item é o do fornecedor (código e ` +
    'unidade dele), então o mesmo ' +
    'item comprado de dois fornecedores aparece em duas linhas. Use "Vincular" para ligar o ' +
    'item a um produto do cadastro (alimenta o relatório de estoque). Custo total = produtos − ' +
    'desconto + ICMS-ST + IPI + frete, seguro e outras despesas do item.',
};

export function ReportsPage(): React.ReactElement {
  const [type, setType] = useState<ReportType>('vendas-produto');
  const [fromDate, setFromDate] = useState(firstDayOfYear());
  const [toDate, setToDate] = useState(lastDayOfYear());
  const [search, setSearch] = useState('');

  const from = useMemo(() => new Date(`${fromDate}T00:00:00`).toISOString(), [fromDate]);
  const to = useMemo(() => new Date(`${toDate}T23:59:59`).toISOString(), [toDate]);

  const queryClient = useQueryClient();
  const [vincular, setVincular] = useState<ItemFornecedor | null>(null);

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
          <div className="space-y-3">
            {GROUPS.map((group) => (
              <div key={group.key} className="flex flex-wrap items-center gap-2">
                <span className="flex w-40 shrink-0 items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  <group.icon className="h-4 w-4" />
                  {group.label}
                </span>
                {REPORTS.filter((report) => report.group === group.key).map((report) => (
                  <button
                    key={report.type}
                    type="button"
                    title={report.description}
                    onClick={() => setType(report.type)}
                    className={`rounded-md border px-3 py-1.5 text-sm font-medium transition-colors ${
                      type === report.type
                        ? 'border-primary bg-primary-soft text-foreground'
                        : 'border-border text-muted-foreground hover:bg-muted hover:text-foreground'
                    }`}
                  >
                    {report.label}
                  </button>
                ))}
              </div>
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
              {REPORT_TOTAL_LABELS[type]?.[key] ?? TOTAL_LABELS[key] ?? labelize(key)}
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
            <h2 className="text-sm font-semibold text-foreground">{reportTitle(type)}</h2>
            <p className="text-xs text-muted-foreground">
              {REPORTS.find((report) => report.type === type)?.description}
            </p>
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
                        {column.format === 'link' ? (
                          <button
                            type="button"
                            className="inline-flex items-center gap-1 text-left text-primary hover:underline"
                            onClick={() => setVincular(itemFornecedor(row))}
                          >
                            <Link2 className="h-3.5 w-3.5 shrink-0" />
                            {row[column.key] ? String(row[column.key]) : 'Vincular'}
                          </button>
                        ) : (
                          renderCell(column, row[column.key])
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <VincularProdutoDialog
        item={vincular}
        onClose={() => setVincular(null)}
        onSaved={() => {
          setVincular(null);
          void queryClient.invalidateQueries({ queryKey: ['report'] });
        }}
      />
    </PageContainer>
  );
}

function itemFornecedor(row: Record<string, string | number | null>): ItemFornecedor {
  const texto = (key: string): string => (row[key] === null || row[key] === undefined ? '' : String(row[key]));
  return {
    fornecedor: texto('fornecedor'),
    cnpj: texto('cnpj'),
    codigo: texto('codigo'),
    descricao: texto('descricao'),
    unidade: texto('unidade'),
    vinculoId: texto('vinculoId') || null,
    produtoId: texto('produtoId') || null,
    fatorConversao: texto('fatorConversao') || null,
  };
}

function reportTitle(type: ReportType): string {
  const report = REPORTS.find((item) => item.type === type);
  if (!report) return '';
  if (report.group === 'fiscal') return report.label;
  if (report.group === 'estoque') return `Estoque — ${report.label.toLowerCase()}`;
  const group = GROUPS.find((item) => item.key === report.group)?.label ?? '';
  return `${group} ${report.label.toLowerCase()}`;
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
  return (
    column.format !== undefined &&
    column.format !== 'text' &&
    column.format !== 'document' &&
    column.format !== 'link'
  );
}

function formatDocumento(value: string): string {
  const digits = value.replace(/\D/g, '');
  if (digits.length === 14) {
    return digits.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
  }
  if (digits.length === 11) {
    return digits.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
  }
  return value;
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
    case 'document':
      return formatDocumento(String(value));
    case 'integer':
    case 'text':
    case 'link':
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
  if (/valor|base|total|custo/i.test(key)) return formatMoney(value, String(value));
  // Quantidades/pesos também são numéricos e precisam de vírgula decimal.
  if (/quantidade|qtd|peso/i.test(key)) return formatQuantidade(value, String(value));
  return String(value);
}
