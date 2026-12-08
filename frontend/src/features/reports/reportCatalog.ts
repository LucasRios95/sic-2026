import {
  ArrowLeftRight,
  BarChart3,
  Boxes,
  Briefcase,
  FileText,
  Inbox,
  Landmark,
  Layers,
  type LucideIcon,
  Package,
  PackageSearch,
  Receipt,
  ShoppingCart,
  Trophy,
  TrendingUp,
  Truck,
  Users,
} from 'lucide-react';

import type { ReportType } from './reports-api';

/**
 * Catálogo dos relatórios: grupos, colunas (ordem, rótulo, formato e cor), filtros
 * rápidos (pílulas), campos do painel "Filtros", rótulos dos totais e notas de
 * critério. A tela (ReportPage) e o hub (ReportsHubPage) só leem daqui.
 */

export type ReportGroup = 'vendas' | 'compras' | 'estoque' | 'fiscal';

/** Tons semânticos do tema — viram fundo suave + texto forte nos badges e ícones. */
export type Tone = 'success' | 'info' | 'warning' | 'accent' | 'destructive' | 'neutral';

export const TONE_CLASSES: Record<Tone, string> = {
  success: 'bg-success-soft text-success',
  info: 'bg-info-soft text-info',
  warning: 'bg-warning-soft text-warning-foreground',
  accent: 'bg-accent-soft text-accent',
  destructive: 'bg-destructive-soft text-destructive',
  neutral: 'bg-muted text-muted-foreground',
};

export const GROUPS: Array<{
  key: ReportGroup;
  label: string;
  description: string;
  icon: LucideIcon;
  tone: Tone;
}> = [
  {
    key: 'vendas',
    label: 'Vendas',
    description: 'NF-e de venda emitidas: produtos, notas e clientes.',
    icon: TrendingUp,
    tone: 'success',
  },
  {
    key: 'compras',
    label: 'Compras',
    description: 'NF-e recebidas dos fornecedores, lidas do XML.',
    icon: ShoppingCart,
    tone: 'info',
  },
  {
    key: 'estoque',
    label: 'Estoque',
    description: 'Movimento do período e consumo pela ficha técnica.',
    icon: Boxes,
    tone: 'warning',
  },
  {
    key: 'fiscal',
    label: 'Fiscal e gerencial',
    description: 'Notas emitidas, apuração, faturamento e rankings.',
    icon: BarChart3,
    tone: 'accent',
  },
];

export interface ReportDef {
  type: ReportType;
  group: ReportGroup;
  label: string;
  description: string;
  icon: LucideIcon;
}

export const REPORTS: ReportDef[] = [
  {
    type: 'vendas-produto',
    group: 'vendas',
    label: 'Vendas por produto',
    description: 'Quantidade, preço médio e valor vendidos de cada produto, com EAN e DUN.',
    icon: Package,
  },
  {
    type: 'vendas-nota',
    group: 'vendas',
    label: 'Vendas por nota',
    description: 'Cada NF-e de venda com seus tributos e total.',
    icon: Receipt,
  },
  {
    type: 'vendas-cliente',
    group: 'vendas',
    label: 'Vendas por cliente',
    description: 'Total vendido a cada cliente no período.',
    icon: Users,
  },
  {
    type: 'compras-nota',
    group: 'compras',
    label: 'Compras por nota',
    description: 'Cada NF-e de compra recebida com seus tributos e total.',
    icon: Receipt,
  },
  {
    type: 'compras-fornecedor',
    group: 'compras',
    label: 'Compras por fornecedor',
    description: 'Total comprado de cada fornecedor no período.',
    icon: Truck,
  },
  {
    type: 'compras-produto',
    group: 'compras',
    label: 'Compras por produto',
    description: 'Quantidade, preço médio e custo de cada item comprado; vínculo com o cadastro.',
    icon: PackageSearch,
  },
  {
    type: 'servicos-tomados',
    group: 'compras',
    label: 'Serviços tomados',
    description: 'Cada NFS-e recebida com ISS, retenções federais e valor líquido.',
    icon: Briefcase,
  },
  {
    type: 'estoque',
    group: 'estoque',
    label: 'Movimento por produto',
    description: 'Compras, saídas, produção e consumo pela ficha técnica, com o saldo do período.',
    icon: ArrowLeftRight,
  },
  {
    type: 'materia-prima',
    group: 'estoque',
    label: 'Matéria-prima por produto',
    description: 'Quanto de cada componente da ficha técnica as saídas consumiram, com o custo estimado.',
    icon: Layers,
  },
  {
    type: 'notas-emitidas',
    group: 'fiscal',
    label: 'Notas emitidas',
    description: 'Todas as NF-e autorizadas, com os totais e tributos de cada uma.',
    icon: FileText,
  },
  {
    type: 'apuracao',
    group: 'fiscal',
    label: 'Apuração',
    description: 'Totais de ICMS, ST, IPI, PIS, COFINS, IBS, CBS e IS.',
    icon: Landmark,
  },
  {
    type: 'faturamento',
    group: 'fiscal',
    label: 'Faturamento',
    description: 'NF-e autorizadas por cliente e por CFOP.',
    icon: BarChart3,
  },
  {
    type: 'entradas',
    group: 'fiscal',
    label: 'Documentos recebidos',
    description: 'DF-e recebidos por emitente e situação.',
    icon: Inbox,
  },
  {
    type: 'rankings',
    group: 'fiscal',
    label: 'Rankings',
    description: 'Os 20 produtos e os 20 clientes de maior valor no período.',
    icon: Trophy,
  },
];

export function findReport(type: string | undefined): ReportDef | undefined {
  return REPORTS.find((report) => report.type === type);
}

// ---------------------------------------------------------------------------
// Colunas
// ---------------------------------------------------------------------------

/**
 * - `code`: código impresso (EAN, NCM, código do produto) — monoespaçado.
 * - `badge`: valor curto com cor por valor (`tones`) e rótulo opcional (`labels`).
 * - `link`: botão do vínculo item do fornecedor → produto do cadastro.
 * - `date`: texto DD/MM/AAAA (ordena pela data).
 */
export type ColumnFormat =
  | 'text'
  | 'code'
  /** Código secundário (EAN, DUN, NCM): mono e discreto. */
  | 'mono'
  | 'integer'
  | 'money'
  | 'quantity'
  | 'percent'
  | 'document'
  | 'badge'
  | 'link'
  /** XML e PDF da nota recebida (o valor da célula é o id do documento). */
  | 'files'
  | 'date';

export interface ReportColumn {
  key: string;
  label: string;
  format?: ColumnFormat;
  /** Cor do badge por valor da célula. */
  tones?: Record<string, Tone>;
  /** Texto exibido por valor da célula (ex.: 'cfop' → 'CFOP'). */
  labels?: Record<string, string>;
  /** Coluna de texto longo: trunca em 1 linha no modo compacto. */
  long?: boolean;
  /** Valor monetário que não se soma no rodapé (preço/custo médio). */
  noSum?: boolean;
  /** Coluna 'files': nome do PDF da nota (DANFE, DANFSe). */
  pdf?: string;
}

export type Row = Record<string, string | number | null>;

const TRIBUTOS_NOTA: ReportColumn[] = [
  { key: 'baseIcms', label: 'Base ICMS', format: 'money' },
  { key: 'valorIcms', label: 'ICMS', format: 'money' },
  { key: 'valorIcmsSt', label: 'ICMS-ST', format: 'money' },
  { key: 'valorIpi', label: 'IPI', format: 'money' },
  { key: 'valorPis', label: 'PIS', format: 'money' },
  { key: 'valorCofins', label: 'COFINS', format: 'money' },
];

const UF: ReportColumn = { key: 'uf', label: 'UF', format: 'badge' };
const CFOPS: ReportColumn = { key: 'cfops', label: 'CFOP', format: 'badge' };

export const COLUMNS: Partial<Record<ReportType, ReportColumn[]>> = {
  'vendas-produto': [
    { key: 'posicao', label: '#', format: 'integer' },
    { key: 'codigo', label: 'Código', format: 'code' },
    { key: 'descricao', label: 'Descrição', long: true },
    { key: 'ean', label: 'EAN', format: 'mono' },
    { key: 'dun', label: 'DUN', format: 'mono' },
    { key: 'ncm', label: 'NCM', format: 'mono' },
    { key: 'unidade', label: 'Un.', format: 'badge' },
    { key: 'notas', label: 'Notas', format: 'integer' },
    { key: 'quantidade', label: 'Quantidade', format: 'quantity' },
    { key: 'precoMedio', label: 'Preço médio', format: 'money', noSum: true },
    { key: 'valorBruto', label: 'Valor bruto', format: 'money' },
    { key: 'descontos', label: 'Descontos', format: 'money' },
    { key: 'valorLiquido', label: 'Valor líquido', format: 'money' },
    { key: 'valorIcmsSt', label: 'ICMS-ST', format: 'money' },
    { key: 'valorIpi', label: 'IPI', format: 'money' },
    { key: 'totalNota', label: 'Total NF-e', format: 'money' },
    { key: 'participacao', label: '% do total', format: 'percent' },
    { key: 'ultimaVenda', label: 'Última venda', format: 'date' },
  ],
  'vendas-nota': [
    { key: 'numero', label: 'Nº', format: 'code' },
    { key: 'serie', label: 'Série' },
    { key: 'data', label: 'Emissão', format: 'date' },
    { key: 'cliente', label: 'Cliente', long: true },
    { key: 'cnpjCpf', label: 'CNPJ/CPF', format: 'document' },
    UF,
    CFOPS,
    ...TRIBUTOS_NOTA,
    { key: 'valorIbs', label: 'IBS', format: 'money' },
    { key: 'valorCbs', label: 'CBS', format: 'money' },
    { key: 'valorProdutos', label: 'Produtos', format: 'money' },
    { key: 'descontos', label: 'Descontos', format: 'money' },
    { key: 'totalNota', label: 'Total NF-e', format: 'money' },
  ],
  'vendas-cliente': [
    { key: 'posicao', label: '#', format: 'integer' },
    { key: 'cliente', label: 'Cliente', long: true },
    { key: 'cnpjCpf', label: 'CNPJ/CPF', format: 'document' },
    UF,
    { key: 'notas', label: 'Notas', format: 'integer' },
    { key: 'valorProdutos', label: 'Produtos', format: 'money' },
    { key: 'descontos', label: 'Descontos', format: 'money' },
    { key: 'valorLiquido', label: 'Valor líquido', format: 'money' },
    { key: 'valorIcmsSt', label: 'ICMS-ST', format: 'money' },
    { key: 'valorIpi', label: 'IPI', format: 'money' },
    { key: 'totalNota', label: 'Total NF-e', format: 'money' },
    { key: 'participacao', label: '% do total', format: 'percent' },
    { key: 'ultimaVenda', label: 'Última venda', format: 'date' },
  ],
  'notas-emitidas': [
    { key: 'numero', label: 'Nº', format: 'code' },
    { key: 'serie', label: 'Série' },
    { key: 'data', label: 'Emissão', format: 'date' },
    { key: 'tipo', label: 'Tipo', format: 'badge', tones: { Saída: 'info', Entrada: 'accent' } },
    { key: 'natureza', label: 'Natureza da operação', long: true },
    CFOPS,
    { key: 'destinatario', label: 'Destinatário', long: true },
    { key: 'cnpjCpf', label: 'CNPJ/CPF', format: 'document' },
    ...TRIBUTOS_NOTA,
    { key: 'valorIbs', label: 'IBS', format: 'money' },
    { key: 'valorCbs', label: 'CBS', format: 'money' },
    { key: 'valorProdutos', label: 'Produtos', format: 'money' },
    { key: 'valorTotal', label: 'Total NF-e', format: 'money' },
  ],
  'compras-nota': [
    { key: 'numero', label: 'Nº', format: 'code' },
    { key: 'serie', label: 'Série' },
    { key: 'data', label: 'Emissão', format: 'date' },
    { key: 'fornecedor', label: 'Fornecedor', long: true },
    { key: 'cnpj', label: 'CNPJ/CPF', format: 'document' },
    UF,
    CFOPS,
    ...TRIBUTOS_NOTA,
    { key: 'valorFrete', label: 'Frete', format: 'money' },
    { key: 'valorSeguro', label: 'Seguro', format: 'money' },
    { key: 'valorOutros', label: 'Outras desp.', format: 'money' },
    { key: 'valorDesconto', label: 'Desconto', format: 'money' },
    { key: 'valorProdutos', label: 'Produtos', format: 'money' },
    { key: 'valorTotal', label: 'Total NF-e', format: 'money' },
    {
      key: 'xml',
      label: 'XML',
      format: 'badge',
      tones: { Completo: 'success', 'Só resumo': 'warning' },
    },
    { key: 'id', label: 'Arquivos', format: 'files', pdf: 'DANFE' },
  ],
  'servicos-tomados': [
    { key: 'numero', label: 'Nº', format: 'code' },
    { key: 'data', label: 'Emissão', format: 'date' },
    { key: 'prestador', label: 'Prestador', long: true },
    { key: 'cnpj', label: 'CNPJ/CPF', format: 'document' },
    { key: 'municipio', label: 'Município' },
    { key: 'codigoServico', label: 'Cód. serviço', format: 'mono' },
    { key: 'servico', label: 'Serviço', long: true },
    { key: 'valorServicos', label: 'Serviços', format: 'money' },
    { key: 'valorIss', label: 'ISS', format: 'money' },
    {
      key: 'issRetido',
      label: 'ISS retido',
      format: 'badge',
      tones: { Retido: 'warning', 'Não retido': 'neutral' },
    },
    { key: 'valorIrrf', label: 'IRRF', format: 'money' },
    { key: 'valorPis', label: 'PIS ret.', format: 'money' },
    { key: 'valorCofins', label: 'COFINS ret.', format: 'money' },
    { key: 'valorCsll', label: 'CSLL ret.', format: 'money' },
    { key: 'valorInss', label: 'INSS ret.', format: 'money' },
    { key: 'valorRetencoes', label: 'Total retido', format: 'money' },
    { key: 'valorLiquido', label: 'Líquido', format: 'money' },
    {
      key: 'xml',
      label: 'XML',
      format: 'badge',
      tones: { Completo: 'success', 'Só resumo': 'warning', Municipal: 'neutral' },
    },
    { key: 'id', label: 'Arquivos', format: 'files', pdf: 'DANFSe' },
  ],
  'compras-fornecedor': [
    { key: 'posicao', label: '#', format: 'integer' },
    { key: 'fornecedor', label: 'Fornecedor', long: true },
    { key: 'cnpj', label: 'CNPJ/CPF', format: 'document' },
    UF,
    { key: 'notas', label: 'Notas', format: 'integer' },
    { key: 'valorTotal', label: 'Valor comprado', format: 'money' },
    { key: 'participacao', label: '% do total', format: 'percent' },
    { key: 'ultimaCompra', label: 'Última compra', format: 'date' },
  ],
  'compras-produto': [
    { key: 'posicao', label: '#', format: 'integer' },
    { key: 'fornecedor', label: 'Fornecedor', long: true },
    { key: 'codigo', label: 'Cód. fornecedor', format: 'code' },
    { key: 'descricao', label: 'Descrição', long: true },
    { key: 'ean', label: 'EAN', format: 'mono' },
    { key: 'eanTrib', label: 'EAN trib. / DUN', format: 'mono' },
    { key: 'ncm', label: 'NCM', format: 'mono' },
    { key: 'unidade', label: 'Un.', format: 'badge' },
    { key: 'produto', label: 'Produto do cadastro', format: 'link' },
    { key: 'notas', label: 'Notas', format: 'integer' },
    { key: 'quantidade', label: 'Quantidade', format: 'quantity' },
    { key: 'quantidadeConvertida', label: 'Qtd. no cadastro', format: 'quantity' },
    { key: 'unidadeCadastro', label: 'Un. cadastro', format: 'badge' },
    { key: 'precoMedio', label: 'Preço médio', format: 'money', noSum: true },
    { key: 'valorProdutos', label: 'Produtos', format: 'money' },
    { key: 'descontos', label: 'Descontos', format: 'money' },
    { key: 'valorIcmsSt', label: 'ICMS-ST', format: 'money' },
    { key: 'valorIpi', label: 'IPI', format: 'money' },
    { key: 'valorFrete', label: 'Frete', format: 'money' },
    { key: 'custoTotal', label: 'Custo total', format: 'money' },
    { key: 'participacao', label: '% do total', format: 'percent' },
    { key: 'ultimaCompra', label: 'Última compra', format: 'date' },
  ],
  estoque: [
    { key: 'codigo', label: 'Código', format: 'code' },
    { key: 'descricao', label: 'Descrição', long: true },
    { key: 'ean', label: 'EAN', format: 'mono' },
    { key: 'dun', label: 'DUN', format: 'mono' },
    { key: 'unidade', label: 'Un.', format: 'badge' },
    {
      key: 'tipo',
      label: 'Origem',
      format: 'badge',
      tones: { Produzido: 'accent', Comprado: 'info' },
    },
    { key: 'comprado', label: 'Comprado', format: 'quantity' },
    { key: 'outrasEntradas', label: 'Outras entradas', format: 'quantity' },
    { key: 'produzido', label: 'Produzido', format: 'quantity' },
    { key: 'saidas', label: 'Saídas', format: 'quantity' },
    { key: 'consumido', label: 'Consumido', format: 'quantity' },
    { key: 'saldo', label: 'Saldo do período', format: 'quantity' },
    { key: 'custoCompras', label: 'Custo das compras', format: 'money' },
    { key: 'custoMedio', label: 'Custo médio', format: 'money', noSum: true },
  ],
  'materia-prima': [
    { key: 'produtoCodigo', label: 'Código', format: 'code' },
    { key: 'produto', label: 'Produto', long: true },
    { key: 'produtoUnidade', label: 'Un.', format: 'badge' },
    { key: 'quantidadeSaida', label: 'Saídas', format: 'quantity' },
    { key: 'nivel', label: 'Nível', format: 'integer' },
    { key: 'componenteCodigo', label: 'Cód. componente', format: 'code' },
    { key: 'componente', label: 'Componente', long: true },
    { key: 'componenteUnidade', label: 'Un. comp.', format: 'badge' },
    {
      key: 'tipo',
      label: 'Tipo',
      format: 'badge',
      tones: { Insumo: 'success', Intermediário: 'accent' },
    },
    { key: 'quantidadePorUnidade', label: 'Qtd. por unidade', format: 'quantity' },
    { key: 'consumo', label: 'Consumo', format: 'quantity' },
    { key: 'custoMedio', label: 'Custo médio', format: 'money', noSum: true },
    { key: 'custoEstimado', label: 'Custo estimado', format: 'money' },
  ],
  faturamento: [
    {
      key: 'dimensao',
      label: 'Agrupado por',
      format: 'badge',
      tones: { cliente: 'info', cfop: 'accent' },
      labels: { cliente: 'Cliente', cfop: 'CFOP' },
    },
    { key: 'grupo', label: 'Cliente / CFOP', long: true },
    { key: 'documentos', label: 'Notas', format: 'integer' },
    { key: 'valorTotal', label: 'Valor', format: 'money' },
  ],
  apuracao: [
    { key: 'tributo', label: 'Tributo', format: 'badge', labels: tributoLabels() },
    { key: 'valor', label: 'Valor', format: 'money', noSum: true },
  ],
  entradas: [
    { key: 'emitenteNome', label: 'Emitente', long: true },
    { key: 'emitenteCnpj', label: 'CNPJ', format: 'document' },
    {
      key: 'status',
      label: 'Situação',
      format: 'badge',
      tones: {
        PENDENTE: 'warning',
        CONFERIDO: 'info',
        ESCRITURADO: 'success',
        DEVOLVIDO: 'destructive',
      },
      labels: {
        PENDENTE: 'Pendente',
        CONFERIDO: 'Conferido',
        ESCRITURADO: 'Escriturado',
        DEVOLVIDO: 'Devolvido',
      },
    },
    { key: 'documentos', label: 'Documentos', format: 'integer' },
    { key: 'valorTotal', label: 'Valor', format: 'money' },
  ],
  rankings: [
    {
      key: 'dimensao',
      label: 'Ranking',
      format: 'badge',
      tones: { produto: 'success', cliente: 'info' },
      labels: { produto: 'Produto', cliente: 'Cliente' },
    },
    { key: 'posicao', label: '#', format: 'integer' },
    { key: 'codigo', label: 'Código', format: 'code' },
    { key: 'descricao', label: 'Produto', long: true },
    { key: 'cliente', label: 'Cliente', long: true },
    { key: 'quantidade', label: 'Quantidade', format: 'quantity' },
    { key: 'documentos', label: 'Notas', format: 'integer' },
    { key: 'valorTotal', label: 'Valor', format: 'money' },
    { key: 'participacao', label: '% dos produtos', format: 'percent' },
  ],
};

function tributoLabels(): Record<string, string> {
  return {
    baseIcms: 'Base ICMS',
    valorIcms: 'ICMS',
    valorIcmsSt: 'ICMS-ST',
    valorIpi: 'IPI',
    valorPis: 'PIS',
    valorCofins: 'COFINS',
    valorIbs: 'IBS',
    valorCbs: 'CBS',
    valorIs: 'IS',
  };
}

// ---------------------------------------------------------------------------
// Filtros
// ---------------------------------------------------------------------------

/** Pílula de filtro rápido (como Ativos/Inativos no QualyMind). A primeira é "Todos". */
export interface QuickFilter {
  key: string;
  label: string;
  match: (row: Row) => boolean;
}

const preenchido = (key: string) => (row: Row) =>
  row[key] !== null && row[key] !== undefined && row[key] !== '';

export const QUICK_FILTERS: Partial<Record<ReportType, QuickFilter[]>> = {
  'vendas-produto': [
    { key: 'com-ean', label: 'Com EAN', match: preenchido('ean') },
    { key: 'sem-ean', label: 'Sem EAN', match: (row) => !preenchido('ean')(row) },
    { key: 'com-dun', label: 'Com DUN', match: preenchido('dun') },
  ],
  'notas-emitidas': [
    { key: 'saida', label: 'Saída', match: (row) => row.tipo === 'Saída' },
    { key: 'entrada', label: 'Entrada', match: (row) => row.tipo === 'Entrada' },
  ],
  'compras-nota': [
    { key: 'completo', label: 'XML completo', match: (row) => row.xml === 'Completo' },
    { key: 'resumo', label: 'Só resumo', match: (row) => row.xml !== 'Completo' },
    { key: 'frete', label: 'Com frete', match: (row) => Number(row.valorFrete) > 0 },
  ],
  'servicos-tomados': [
    { key: 'iss-retido', label: 'ISS retido', match: (row) => row.issRetido === 'Retido' },
    { key: 'com-retencao', label: 'Com retenção', match: (row) => Number(row.valorRetencoes) > 0 },
    { key: 'sem-xml', label: 'Sem XML', match: (row) => row.xml !== 'Completo' },
  ],
  'compras-produto': [
    { key: 'vinculados', label: 'Vinculados', match: preenchido('vinculoId') },
    {
      key: 'sem-vinculo',
      label: 'Sem vínculo',
      match: (row) => !preenchido('vinculoId')(row),
    },
    { key: 'sugestao', label: 'Com sugestão', match: preenchido('sugestaoProdutoId') },
  ],
  estoque: [
    { key: 'comprados', label: 'Comprados', match: (row) => row.tipo === 'Comprado' },
    { key: 'produzidos', label: 'Produzidos', match: (row) => row.tipo === 'Produzido' },
    { key: 'negativo', label: 'Saldo negativo', match: (row) => Number(row.saldo) < 0 },
  ],
  'materia-prima': [
    { key: 'insumos', label: 'Insumos', match: (row) => row.tipo === 'Insumo' },
    { key: 'intermediarios', label: 'Intermediários', match: (row) => row.tipo === 'Intermediário' },
    {
      key: 'sem-custo',
      label: 'Sem custo',
      match: (row) => row.tipo === 'Insumo' && !preenchido('custoEstimado')(row),
    },
  ],
  faturamento: [
    { key: 'cliente', label: 'Por cliente', match: (row) => row.dimensao === 'cliente' },
    { key: 'cfop', label: 'Por CFOP', match: (row) => row.dimensao === 'cfop' },
  ],
  rankings: [
    { key: 'produto', label: 'Produtos', match: (row) => row.dimensao === 'produto' },
    { key: 'cliente', label: 'Clientes', match: (row) => row.dimensao === 'cliente' },
  ],
};

/** Campos do painel "Filtros": um select por coluna, com as opções tiradas das linhas. */
export const FILTER_FIELDS: Partial<Record<ReportType, string[]>> = {
  'vendas-produto': ['unidade', 'ncm'],
  'vendas-nota': ['cliente', 'uf', 'cfops'],
  'vendas-cliente': ['uf'],
  'notas-emitidas': ['natureza', 'destinatario', 'cfops'],
  'compras-nota': ['fornecedor', 'uf', 'cfops'],
  'servicos-tomados': ['prestador', 'municipio', 'codigoServico', 'issRetido'],
  'compras-fornecedor': ['uf'],
  'compras-produto': ['fornecedor', 'unidade', 'ncm'],
  estoque: ['unidade'],
  'materia-prima': ['produto', 'componente'],
  entradas: ['status', 'emitenteNome'],
};

/** Totais que, clicados, aplicam a pílula correspondente. */
export const KPI_QUICK_FILTER: Partial<Record<ReportType, Record<string, string>>> = {
  'compras-produto': { semVinculo: 'sem-vinculo', comSugestao: 'sugestao' },
  'compras-nota': { semXml: 'resumo' },
  'servicos-tomados': { semXml: 'sem-xml' },
  'materia-prima': { insumosSemCusto: 'sem-custo' },
};

// ---------------------------------------------------------------------------
// Totais e notas
// ---------------------------------------------------------------------------

export const TOTAL_LABELS: Record<string, string> = {
  produtos: 'Produtos',
  notas: 'Notas',
  clientes: 'Clientes',
  fornecedores: 'Fornecedores',
  documentos: 'Documentos',
  pendentes: 'Pendentes',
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
  valorIbs: 'IBS',
  valorCbs: 'CBS',
  valorIs: 'IS',
  valorProdutos: 'Produtos',
  valorTotal: 'Total NF-e',
  totalNota: 'Total NF-e',
  custoTotal: 'Custo total',
  semVinculo: 'Itens sem vínculo',
  comSugestao: 'Sem vínculo, com produto de mesmo EAN/DUN',
  notasCompra: 'Notas de compra',
  comprasSemVinculo: 'Itens de compra sem vínculo',
  unidadeDiferente: 'Produtos com unidade diferente',
  custoCompras: 'Custo das compras',
  semFicha: 'Produtos sem ficha técnica',
  componentes: 'Componentes consumidos',
  insumosSemCusto: 'Insumos sem compra no período',
  custoEstimado: 'Custo estimado dos insumos',
  prestadores: 'Prestadores',
  valorFrete: 'Frete',
  valorServicos: 'Serviços',
  valorIss: 'ISS',
  valorIssRetido: 'ISS retido',
  valorRetencoes: 'Total retido',
};

export const REPORT_TOTAL_LABELS: Partial<Record<ReportType, Record<string, string>>> = {
  'vendas-produto': { produtos: 'Produtos vendidos', notas: 'Notas de venda' },
  'vendas-nota': { notas: 'Notas de venda' },
  'vendas-cliente': { notas: 'Notas de venda' },
  'notas-emitidas': { notas: 'Notas emitidas', valorTotal: 'Total das notas' },
  'compras-nota': { notas: 'Notas de compra' },
  'servicos-tomados': { notas: 'NFS-e tomadas', semXml: 'Sem XML do padrão nacional', valorLiquido: 'Valor líquido' },
  'compras-fornecedor': { notas: 'Notas de compra', valorTotal: 'Valor comprado' },
  estoque: { produtos: 'Produtos movimentados', semXml: 'Notas de compra sem XML' },
  'materia-prima': { produtos: 'Produtos com ficha que saíram' },
  'compras-produto': {
    produtos: 'Itens comprados',
    notas: 'Notas com XML',
    semXml: 'Notas fora (sem XML)',
  },
  faturamento: { valorTotal: 'Total das notas', valorProdutos: 'Produtos' },
  apuracao: { documentos: 'Notas autorizadas' },
  entradas: { documentos: 'Documentos recebidos', valorTotal: 'Valor recebido' },
  rankings: { produtos: 'Produtos no ranking', clientes: 'Clientes no ranking' },
};

/** Totais que pedem atenção (pendência do usuário) — ícone âmbar. */
export const ALERT_TOTALS = new Set([
  'semXml',
  'semVinculo',
  'comSugestao',
  'comprasSemVinculo',
  'unidadeDiferente',
  'semFicha',
  'insumosSemCusto',
  'pendentes',
]);

const TOTAL_NFE_NOTA =
  'Total NF-e = produtos − desconto + ICMS-ST + IPI + frete, seguro e outras despesas do item.';

const CRITERIO_VENDA =
  'NF-e autorizadas de saída, finalidade normal e CFOP de venda. Bonificações, remessas, ' +
  'transferências e devoluções não entram.';

const CRITERIO_COMPRA =
  'NF-e (modelo 55) recebidas contra o CNPJ da empresa, fora as devolvidas e as manifestadas ' +
  'como desconhecidas ou operação não realizada.';

export const REPORT_NOTES: Partial<Record<ReportType, string>> = {
  'vendas-produto':
    `${CRITERIO_VENDA} Produto vendido em unidades diferentes aparece em uma linha por ` +
    `unidade. EAN e DUN são os do cadastro do produto. ${TOTAL_NFE_NOTA}`,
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
  'servicos-tomados':
    'NFS-e recebidas contra o CNPJ da empresa (Portal Nacional ou XML importado), fora as ' +
    'devolvidas. ISS, retenções e líquido vêm do XML do padrão nacional; NFS-e municipal entra ' +
    'só pelo valor total. ISS retido = retido pelo tomador ou intermediário (tpRetISSQN 2 ou 3); ' +
    'PIS/COFINS só contam como retidos quando o XML marca a retenção. Total retido = federais + ' +
    'ISS retido.',
  'compras-fornecedor': `${CRITERIO_COMPRA} Usa o valor total de cada nota, então conta também as que ainda não têm XML completo.`,
  'compras-produto':
    `${CRITERIO_COMPRA} Só notas com XML completo. O item é o do fornecedor (código e ` +
    'unidade dele), então o mesmo item comprado de dois fornecedores aparece em duas linhas. ' +
    'Use "Vincular" para ligar o item a um produto do cadastro (alimenta o estoque); quando o ' +
    'EAN ou o DUN do fornecedor é o de um produto do cadastro, o vínculo já vem sugerido. EAN e ' +
    'EAN trib./DUN são os do XML do fornecedor. Custo total = produtos − desconto + ICMS-ST + ' +
    'IPI + frete, seguro e outras despesas do item.',
  estoque:
    'Comprado: itens das NF-e de compra (com XML completo) vinculados ao produto, convertidos ' +
    'pelo fator do vínculo — vincule em Compras por produto. Saídas e outras entradas: NF-e ' +
    'emitidas pela empresa (fora simples faturamento e serviço). Produto com ficha técnica é ' +
    'considerado produzido na saída e consome os componentes da ficha. Saldo do período = ' +
    'comprado + outras entradas + produzido − saídas − consumido.',
  'materia-prima':
    'Saídas: as mesmas do relatório de estoque (NF-e de saída emitidas, fora simples ' +
    'faturamento e serviço). Consumo = saídas × quantidade da ficha técnica, em todos os ' +
    'níveis (nível 2 = componente de um componente). Custo estimado = consumo × custo médio ' +
    'das compras vinculadas no período, só nos insumos — o custo do intermediário já está ' +
    'nos insumos dele. Produto sem ficha técnica não aparece; cadastre a ficha na tela do produto.',
  apuracao: 'Soma dos tributos destacados nas NF-e autorizadas emitidas no período.',
  faturamento: 'NF-e autorizadas emitidas no período — os 50 maiores clientes e CFOPs.',
  entradas: 'DF-e recebidos no período, por emitente e situação (os 100 maiores).',
};
