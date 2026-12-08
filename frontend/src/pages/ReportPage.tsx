import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, Navigate, useParams } from '@tanstack/react-router';
import {
  AlertTriangle,
  ChevronRight,
  CircleDollarSign,
  Download,
  Hash,
  Inbox,
  Info,
  Loader2,
  Maximize2,
  Minimize2,
  Printer,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';

import { FilterGroup, FiltersDropdown } from '@/features/reports/FiltersDropdown';
import { IconBox } from '@/features/reports/IconBox';
import {
  ALERT_TOTALS,
  COLUMNS,
  FILTER_FIELDS,
  findReport,
  GROUPS,
  KPI_QUICK_FILTER,
  QUICK_FILTERS,
  REPORT_NOTES,
  REPORT_TOTAL_LABELS,
  REPORTS,
  type ReportColumn,
  type ReportDef,
  type Row,
  TONE_CLASSES,
  TOTAL_LABELS,
  type Tone,
} from '@/features/reports/reportCatalog';
import {
  compareRows,
  downloadCsv,
  formatCell,
  isEmpty,
  labelize,
  normalize,
  toCsv,
} from '@/features/reports/reportFormat';
import { ReportPager } from '@/features/reports/ReportPager';
import { getReport } from '@/features/reports/reports-api';
import { ReportTable, type SortState } from '@/features/reports/ReportTable';
import {
  type ItemFornecedor,
  VincularProdutoDialog,
} from '@/features/reports/VincularProdutoDialog';
import { formatMoney } from '@/lib/format';
import { cn } from '@/lib/utils';
import { PageContainer } from '@/shared/components/PageContainer';
import { Button } from '@/shared/components/ui/Button';
import { Card } from '@/shared/components/ui/Card';
import { Input } from '@/shared/components/ui/Input';
import { usePersistentState } from '@/shared/hooks/usePersistentState';

const TODOS = 'todos';

interface EstadoRelatorio {
  pill: string;
  filters: Record<string, string>;
  search: string;
  sort: SortState | null;
  pageSize: number;
}

const ESTADO_INICIAL: EstadoRelatorio = {
  pill: TODOS,
  filters: {},
  search: '',
  sort: null,
  pageSize: 25,
};

/** Rota /reports/$type: valida o tipo e monta a tela (com estado próprio por relatório). */
export function ReportPage(): React.ReactElement {
  const { type } = useParams({ strict: false }) as { type?: string };
  const report = findReport(type);
  if (!report) return <Navigate to="/reports" />;
  return <ReportView key={report.type} report={report} />;
}

function ReportView({ report }: { report: ReportDef }): React.ReactElement {
  const { type } = report;
  const group = GROUPS.find((item) => item.key === report.group)!;

  // Período compartilhado entre os relatórios; o resto do filtro é de cada relatório.
  const [periodo, setPeriodo] = usePersistentState('sic-reports:periodo', periodoDoAno(0));
  const [estado, setEstado] = usePersistentState<EstadoRelatorio>(
    `sic-reports:${type}`,
    ESTADO_INICIAL,
  );
  const [expandido, setExpandido] = usePersistentState('sic-reports:expandido', false);
  const [page, setPage] = useState(1);
  const [imprimindo, setImprimindo] = useState(false);
  const [vincular, setVincular] = useState<ItemFornecedor | null>(null);
  const queryClient = useQueryClient();

  const from = useMemo(() => new Date(`${periodo.from}T00:00:00`).toISOString(), [periodo.from]);
  const to = useMemo(() => new Date(`${periodo.to}T23:59:59`).toISOString(), [periodo.to]);
  const periodoValido = !!periodo.from && !!periodo.to && periodo.from <= periodo.to;

  const query = useQuery({
    queryKey: ['report', type, from, to],
    queryFn: () => getReport({ type, from, to }),
    enabled: periodoValido,
  });

  const rows = useMemo<Row[]>(() => query.data?.rows ?? [], [query.data]);
  const columns = useMemo<ReportColumn[]>(
    () =>
      COLUMNS[type] ??
      Array.from(new Set(rows.flatMap((row) => Object.keys(row)))).map((key) => ({
        key,
        label: labelize(key),
      })),
    [type, rows],
  );
  const columnByKey = useMemo(() => new Map(columns.map((c) => [c.key, c])), [columns]);
  const quickFilters = QUICK_FILTERS[type] ?? [];
  const filterFields = (FILTER_FIELDS[type] ?? []).filter((key) => columnByKey.has(key));

  // Opções de cada select do painel: os valores que existem nas linhas.
  const filterOptions = useMemo(() => {
    const options = new Map<string, string[]>();
    for (const key of filterFields) {
      const valores = new Set<string>();
      for (const row of rows) if (!isEmpty(row[key])) valores.add(String(row[key]));
      options.set(
        key,
        Array.from(valores).sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true })),
      );
    }
    return options;
  }, [rows, filterFields.join('|')]); // eslint-disable-line react-hooks/exhaustive-deps

  // Filtros ativos que ainda fazem sentido (o valor guardado pode não existir no período).
  const filtrosAtivos = Object.entries(estado.filters).filter(
    ([key, value]) => value && filterFields.includes(key),
  );

  // Painel + busca (sem a pílula): base das contagens das pílulas.
  const semPilula = useMemo(() => {
    const termo = normalize(estado.search.trim());
    return rows.filter((row) => {
      for (const [key, value] of filtrosAtivos) if (String(row[key] ?? '') !== value) return false;
      if (!termo) return true;
      return columns.some((column) => {
        const valor = row[column.key];
        if (isEmpty(valor)) return false;
        return (
          normalize(String(valor)).includes(termo) ||
          normalize(formatCell(column, valor)).includes(termo)
        );
      });
    });
  }, [rows, columns, estado.search, JSON.stringify(filtrosAtivos)]); // eslint-disable-line react-hooks/exhaustive-deps

  const pilulaAtiva = quickFilters.find((filter) => filter.key === estado.pill);
  const filtradas = useMemo(() => {
    const base = pilulaAtiva ? semPilula.filter(pilulaAtiva.match) : semPilula;
    const coluna = estado.sort ? columnByKey.get(estado.sort.key) : undefined;
    return coluna ? [...base].sort(compareRows(coluna, estado.sort!.direction)) : base;
  }, [semPilula, pilulaAtiva, estado.sort, columnByKey]);

  // Filtro mudou: volta para a 1ª página.
  useEffect(() => setPage(1), [estado.pill, estado.search, estado.pageSize, JSON.stringify(estado.filters), from, to]); // eslint-disable-line react-hooks/exhaustive-deps

  const tamanho = estado.pageSize === 0 ? filtradas.length || 1 : estado.pageSize;
  const totalPaginas = Math.max(1, Math.ceil(filtradas.length / tamanho));
  const paginaAtual = Math.min(page, totalPaginas);
  const visiveis = imprimindo
    ? filtradas
    : filtradas.slice((paginaAtual - 1) * tamanho, paginaAtual * tamanho);

  // Impressão/PDF: renderiza todas as linhas filtradas e chama o diálogo do navegador.
  useEffect(() => {
    if (!imprimindo) return;
    const fim = (): void => setImprimindo(false);
    window.addEventListener('afterprint', fim, { once: true });
    const timer = window.setTimeout(() => window.print(), 50);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('afterprint', fim);
    };
  }, [imprimindo]);

  const atualizar = (patch: Partial<EstadoRelatorio>): void =>
    setEstado((atual) => ({ ...atual, ...patch }));

  const limparFiltros = (): void =>
    setEstado((atual) => ({ ...atual, pill: TODOS, filters: {}, search: '' }));

  const ordenar = (key: string): void => {
    const atual = estado.sort;
    const coluna = columnByKey.get(key);
    // 1º clique: números do maior para o menor, texto de A a Z; 3º clique tira a ordem.
    const inicial: 'asc' | 'desc' = coluna && coluna.format && ['money', 'quantity', 'integer', 'percent'].includes(coluna.format) ? 'desc' : 'asc';
    if (!atual || atual.key !== key) return atualizar({ sort: { key, direction: inicial } });
    if (atual.direction === inicial) {
      return atualizar({ sort: { key, direction: inicial === 'asc' ? 'desc' : 'asc' } });
    }
    atualizar({ sort: null });
  };

  function exportarCsv(): void {
    if (filtradas.length === 0) return;
    downloadCsv(`${type}-${periodo.from}-a-${periodo.to}.csv`, toCsv(columns, filtradas));
    toast.success(`${filtradas.length.toLocaleString('pt-BR')} linha(s) exportada(s).`);
  }

  const totais = Object.entries(query.data?.totals ?? {});
  const kpiFiltro = KPI_QUICK_FILTER[type] ?? {};
  const irmaos = REPORTS.filter((item) => item.group === report.group);
  const nota = REPORT_NOTES[type];
  const geradoEm = query.dataUpdatedAt
    ? new Date(query.dataUpdatedAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })
    : null;
  const qtdFiltros = filtrosAtivos.length + (estado.search.trim() ? 1 : 0) + (pilulaAtiva ? 1 : 0);

  return (
    <PageContainer maxWidth="full" className="print:p-0">
      {/* Trilha + título */}
      <div className="space-y-3">
        <nav className="flex items-center gap-1 text-xs text-muted-foreground print:hidden" aria-label="Trilha">
          <Link to="/reports" className="hover:text-primary">
            Relatórios
          </Link>
          <ChevronRight className="h-3 w-3" />
          <span>{group.label}</span>
          <ChevronRight className="h-3 w-3" />
          <span className="font-medium text-foreground">{report.label}</span>
        </nav>

        <header className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3">
            <IconBox tone={group.tone} icon={report.icon} className="print:hidden" />
            <div className="min-w-0">
              <h1 className="font-display text-2xl font-bold tracking-tight text-foreground">
                {report.label}
              </h1>
              <p className="mt-0.5 text-sm text-muted-foreground">
                {report.description}
                <span className="whitespace-nowrap">
                  {' '}· {formatData(periodo.from)} a {formatData(periodo.to)}
                  {geradoEm && ` · Gerado em ${geradoEm}`}
                </span>
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2 print:hidden">
            <Button
              variant="outline"
              size="sm"
              onClick={() => void query.refetch()}
              disabled={query.isFetching || !periodoValido}
              title="Recarregar os dados"
            >
              <RefreshCw className={cn('h-4 w-4', query.isFetching && 'animate-spin')} />
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setImprimindo(true)}
              disabled={filtradas.length === 0}
            >
              <Printer className="h-4 w-4" />
              PDF
            </Button>
            <Button variant="outline" size="sm" onClick={exportarCsv} disabled={filtradas.length === 0}>
              <Download className="h-4 w-4" />
              CSV
            </Button>
          </div>
        </header>
      </div>

      {/* Indicadores do período */}
      {totais.length > 0 && (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(210px,1fr))] gap-3 print:hidden">
          {totais.map(([key, value]) => {
            const pilula = kpiFiltro[key];
            const alerta = ALERT_TOTALS.has(key) && Number(value) > 0;
            const dinheiro = /^(valor|base|total|custo|descontos)/i.test(key);
            const tone: Tone = alerta ? 'warning' : dinheiro ? 'success' : 'info';
            const Icone = alerta ? AlertTriangle : dinheiro ? CircleDollarSign : Hash;
            const conteudo = (
              <>
                <span className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-xl', TONE_CLASSES[tone])}>
                  <Icone className="h-[18px] w-[18px]" />
                </span>
                <span className="min-w-0">
                  <span className="block whitespace-nowrap font-display text-lg font-bold leading-tight tabular-nums text-foreground">
                    {dinheiro ? formatMoney(value) : Number(value).toLocaleString('pt-BR')}
                  </span>
                  <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">
                    {REPORT_TOTAL_LABELS[type]?.[key] ?? TOTAL_LABELS[key] ?? labelize(key)}
                  </span>
                </span>
              </>
            );
            return pilula && Number(value) > 0 ? (
              <button
                key={key}
                type="button"
                onClick={() => atualizar({ pill: pilula })}
                title="Mostrar só essas linhas"
                className="flex items-center gap-3 rounded-lg border border-border bg-card p-4 text-left shadow-card transition-colors hover:border-warning/60"
              >
                {conteudo}
              </button>
            ) : (
              <div key={key} className="flex items-center gap-3 rounded-lg border border-border bg-card p-4 shadow-card">
                {conteudo}
              </div>
            );
          })}
        </div>
      )}

      <Card className="overflow-visible border print:border-0 print:shadow-none">
        {/* Abas: os outros relatórios do mesmo grupo */}
        {irmaos.length > 1 && (
          <div className="flex gap-1 overflow-x-auto overflow-y-hidden border-b-2 border-border px-4 pt-3 print:hidden">
            {irmaos.map((item) => {
              const ativo = item.type === type;
              return (
                <Link
                  key={item.type}
                  to="/reports/$type"
                  params={{ type: item.type }}
                  className={cn(
                    '-mb-0.5 inline-flex items-center gap-1.5 whitespace-nowrap border-b-2 px-3 pb-2.5 pt-1 text-sm transition-colors',
                    ativo
                      ? 'border-primary font-semibold text-primary'
                      : 'border-transparent text-muted-foreground hover:text-foreground',
                  )}
                >
                  {item.label}
                  {ativo && query.data && (
                    <span className="rounded-full bg-primary-soft px-1.5 py-px text-[10px] font-semibold text-primary">
                      {rows.length.toLocaleString('pt-BR')}
                    </span>
                  )}
                </Link>
              );
            })}
          </div>
        )}

        {/* Barra de ferramentas */}
        <div className="flex flex-wrap items-center gap-2 p-4 print:hidden">
          {quickFilters.length > 0 && (
            <div className="flex flex-wrap items-center gap-0.5">
              <Pill
                label="Todos"
                count={semPilula.length}
                active={!pilulaAtiva}
                onClick={() => atualizar({ pill: TODOS })}
              />
              {quickFilters.map((filter) => (
                <Pill
                  key={filter.key}
                  label={filter.label}
                  count={semPilula.filter(filter.match).length}
                  active={pilulaAtiva?.key === filter.key}
                  onClick={() => atualizar({ pill: filter.key })}
                />
              ))}
            </div>
          )}

          <div className="relative min-w-[220px] flex-1">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              placeholder="Pesquisar em todas as colunas..."
              className="h-9 pl-9 pr-8 text-sm"
              value={estado.search}
              onChange={(e) => atualizar({ search: e.target.value })}
            />
            {estado.search && (
              <button
                type="button"
                onClick={() => atualizar({ search: '' })}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
                aria-label="Limpar pesquisa"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="ml-auto flex items-center gap-2">
            <div className="flex items-center gap-1.5 rounded-lg border border-border px-2 py-1">
              <input
                type="date"
                aria-label="Período de"
                value={periodo.from}
                onChange={(e) => setPeriodo((p) => ({ ...p, from: e.target.value }))}
                className="h-7 bg-transparent text-xs text-foreground outline-none"
              />
              <span className="text-xs text-muted-foreground">até</span>
              <input
                type="date"
                aria-label="Período até"
                value={periodo.to}
                onChange={(e) => setPeriodo((p) => ({ ...p, to: e.target.value }))}
                className="h-7 bg-transparent text-xs text-foreground outline-none"
              />
            </div>

            <button
              type="button"
              onClick={() => setExpandido(!expandido)}
              aria-pressed={expandido}
              title={expandido ? 'Compactar linhas' : 'Expandir linhas'}
              className={cn(
                'inline-flex h-9 w-9 items-center justify-center rounded-lg border transition-colors',
                expandido
                  ? 'border-primary/50 bg-primary-soft text-primary'
                  : 'border-border text-muted-foreground hover:text-foreground',
              )}
            >
              {expandido ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
            </button>

            <FiltersDropdown activeCount={filtrosAtivos.length} onClear={limparFiltros}>
              <FilterGroup label="Período">
                <div className="grid grid-cols-2 gap-1.5">
                  {PRESETS.map((preset) => {
                    const valor = preset.range();
                    const ativo = valor.from === periodo.from && valor.to === periodo.to;
                    return (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => setPeriodo(valor)}
                        className={cn(
                          'rounded-md border px-2 py-1.5 text-xs font-medium transition-colors',
                          ativo
                            ? 'border-primary bg-primary-soft text-primary'
                            : 'border-border text-muted-foreground hover:bg-muted hover:text-foreground',
                        )}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>
              </FilterGroup>
              {filterFields.map((key) => {
                const column = columnByKey.get(key)!;
                const options = filterOptions.get(key) ?? [];
                return (
                  <FilterGroup key={key} label={column.label} htmlFor={`filtro-${key}`}>
                    <select
                      id={`filtro-${key}`}
                      value={estado.filters[key] ?? ''}
                      onChange={(e) =>
                        atualizar({ filters: { ...estado.filters, [key]: e.target.value } })
                      }
                      className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <option value="">Todos</option>
                      {options.map((option) => (
                        <option key={option} value={option}>
                          {formatCell(column, option)}
                        </option>
                      ))}
                    </select>
                  </FilterGroup>
                );
              })}
            </FiltersDropdown>
          </div>
        </div>

        {nota && (
          <p className="flex gap-2 border-y border-border bg-muted/30 px-4 py-2 text-xs leading-relaxed text-muted-foreground print:hidden">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            {nota}
          </p>
        )}

        {/* Conteúdo */}
        {!periodoValido ? (
          <Estado icon={AlertTriangle} texto="Informe um período válido (a data inicial não pode ser depois da final)." />
        ) : query.isLoading ? (
          <div className="flex items-center justify-center gap-2 p-12 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            Carregando relatório...
          </div>
        ) : query.isError ? (
          <Estado
            icon={AlertTriangle}
            texto="Não foi possível carregar o relatório."
            acao={<Button variant="outline" size="sm" onClick={() => void query.refetch()}>Tentar de novo</Button>}
          />
        ) : filtradas.length === 0 ? (
          rows.length === 0 ? (
            <Estado icon={Inbox} texto="Nenhum dado encontrado para o período." />
          ) : (
            <Estado
              icon={Search}
              texto="Nenhuma linha corresponde aos filtros aplicados."
              acao={<Button variant="outline" size="sm" onClick={limparFiltros}>Limpar filtros</Button>}
            />
          )
        ) : (
          <>
            {qtdFiltros > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 px-4 pt-3 text-xs print:hidden">
                <span className="text-muted-foreground">Filtrando:</span>
                {pilulaAtiva && (
                  <Chip texto={pilulaAtiva.label} onRemove={() => atualizar({ pill: TODOS })} />
                )}
                {filtrosAtivos.map(([key, value]) => {
                  const column = columnByKey.get(key)!;
                  return (
                    <Chip
                      key={key}
                      texto={`${column.label}: ${formatCell(column, value)}`}
                      onRemove={() => atualizar({ filters: { ...estado.filters, [key]: '' } })}
                    />
                  );
                })}
                {estado.search.trim() && (
                  <Chip texto={`"${estado.search.trim()}"`} onRemove={() => atualizar({ search: '' })} />
                )}
                <span className="ml-1 text-muted-foreground">
                  {filtradas.length.toLocaleString('pt-BR')} de {rows.length.toLocaleString('pt-BR')} linha(s)
                </span>
              </div>
            )}
            <div className="pt-3 print:pt-0">
              <ReportTable
                columns={columns}
                rows={visiveis}
                filteredRows={filtradas}
                sort={estado.sort}
                onSort={ordenar}
                expanded={expandido || imprimindo}
                onLink={type === 'compras-produto' ? (row) => setVincular(itemFornecedor(row)) : undefined}
              />
            </div>
            <ReportPager
              total={filtradas.length}
              page={paginaAtual}
              pageSize={estado.pageSize}
              onPageChange={setPage}
              onPageSizeChange={(size) => atualizar({ pageSize: size })}
            />
          </>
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

// ---------------------------------------------------------------------------
// Peças da tela
// ---------------------------------------------------------------------------

function Pill({
  label,
  count,
  active,
  onClick,
}: {
  label: string;
  count: number;
  active: boolean;
  onClick: () => void;
}): React.ReactElement {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs transition-colors',
        active
          ? 'bg-muted font-semibold text-foreground'
          : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground',
      )}
    >
      {label}
      <span
        className={cn(
          'rounded-full px-1.5 py-px text-[10px] font-semibold tabular-nums',
          active ? 'bg-foreground text-background' : 'bg-border text-muted-foreground',
        )}
      >
        {count.toLocaleString('pt-BR')}
      </span>
    </button>
  );
}

function Chip({ texto, onRemove }: { texto: string; onRemove: () => void }): React.ReactElement {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-primary-soft py-0.5 pl-2.5 pr-1 font-medium text-primary">
      {texto}
      <button
        type="button"
        onClick={onRemove}
        className="rounded-full p-0.5 hover:bg-primary/15"
        aria-label={`Remover filtro ${texto}`}
      >
        <X className="h-3 w-3" />
      </button>
    </span>
  );
}

function Estado({
  icon: Icone,
  texto,
  acao,
}: {
  icon: React.ComponentType<{ className?: string }>;
  texto: string;
  acao?: React.ReactNode;
}): React.ReactElement {
  return (
    <div className="flex flex-col items-center gap-3 px-4 py-14 text-center text-sm text-muted-foreground">
      <Icone className="h-9 w-9 text-muted-foreground/50" />
      <p>{texto}</p>
      {acao}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Período
// ---------------------------------------------------------------------------

function iso(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function periodoDoAno(deslocamento: number): { from: string; to: string } {
  const ano = new Date().getFullYear() + deslocamento;
  return { from: `${ano}-01-01`, to: `${ano}-12-31` };
}

function periodoDoMes(deslocamento: number): { from: string; to: string } {
  const hoje = new Date();
  const inicio = new Date(hoje.getFullYear(), hoje.getMonth() + deslocamento, 1);
  const fim = new Date(hoje.getFullYear(), hoje.getMonth() + deslocamento + 1, 0);
  return { from: iso(inicio), to: iso(fim) };
}

const PRESETS: Array<{ label: string; range: () => { from: string; to: string } }> = [
  { label: 'Este mês', range: () => periodoDoMes(0) },
  { label: 'Mês passado', range: () => periodoDoMes(-1) },
  { label: 'Este ano', range: () => periodoDoAno(0) },
  { label: 'Ano passado', range: () => periodoDoAno(-1) },
];

function formatData(value: string): string {
  const [y, m, d] = value.split('-');
  return y && m && d ? `${d}/${m}/${y}` : value;
}

function itemFornecedor(row: Row): ItemFornecedor {
  const texto = (key: string): string => (isEmpty(row[key]) ? '' : String(row[key]));
  return {
    fornecedor: texto('fornecedor'),
    cnpj: texto('cnpj'),
    codigo: texto('codigo'),
    descricao: texto('descricao'),
    unidade: texto('unidade'),
    vinculoId: texto('vinculoId') || null,
    produtoId: texto('produtoId') || null,
    fatorConversao: texto('fatorConversao') || null,
    sugestaoProdutoId: texto('sugestaoProdutoId') || null,
  };
}
