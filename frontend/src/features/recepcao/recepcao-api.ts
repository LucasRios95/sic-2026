import { useAuthStore } from '@/features/auth/auth-store';
import { env } from '@/env';
import { api } from '@/lib/api';

function companyOrThrow(): string {
  const id = useAuthStore.getState().selectedCompanyId;
  if (!id) throw new Error('Empresa não selecionada');
  return id;
}

export type ReceivedDocumentStatus =
  | 'PENDENTE'
  | 'CONFERIDO'
  | 'ESCRITURADO'
  | 'DEVOLVIDO';

export type TipoDFe =
  | 'NFE_55'
  | 'NFCE_65'
  | 'NFSE_MUNICIPAL'
  | 'NFSE_NACIONAL'
  | 'CTE_57'
  | 'CTE_67_OS'
  | 'MDFE_58'
  | 'NFCOM'
  | 'DCE';

export type OrigemCaptura =
  | 'sefaz_distribuicao'
  | 'adn_nfse'
  | 'focus_nfsen'
  | 'upload_xml'
  | 'upload_pdf';

export type TipoManifestacao =
  | 'CIENCIA_OPERACAO'
  | 'CONFIRMACAO_OPERACAO'
  | 'DESCONHECIMENTO_OPERACAO'
  | 'OPERACAO_NAO_REALIZADA';

export interface ReceivedDocument {
  id: string;
  companyId: string;
  supplierId: string | null;
  tipo: TipoDFe;
  chaveAcesso: string | null;
  numero: string | null;
  serie: string | null;
  emitenteCnpj: string;
  emitenteNome: string;
  emitenteUf: string | null;
  dhEmissao: string;
  valorTotal: string;
  nsu: string | null;
  versaoFocus: string | null;
  status: ReceivedDocumentStatus;
  resumoXml: string | null;
  xmlCompleto: string | null;
  origemCaptura: OrigemCaptura;
  capturedAt: string;
  conferidoEm: string | null;
  conferidoBy: string | null;
  escrituradoEm: string | null;
  observacoes: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Mercadoria (NF-e), serviço (NFS-e), transporte (CT-e) ou outros (MDF-e, NFCom…). */
export type CategoriaDfe = 'MERCADORIA' | 'SERVICO' | 'TRANSPORTE' | 'OUTROS';

/** Valores lidos do XML completo; cada categoria preenche os seus, o resto vem nulo. */
export interface ValoresDocumento {
  valorProdutos: string | null;
  valorFrete: string | null;
  valorSeguro: string | null;
  valorDesconto: string | null;
  valorOutros: string | null;
  valorIpi: string | null;
  valorIcms: string | null;
  valorIcmsSt: string | null;
  cfops: string | null;
  tipoNota: string | null;
  valorServicos: string | null;
  valorIss: string | null;
  issRetido: boolean | null;
  valorIrrf: string | null;
  valorPisRetido: string | null;
  valorCofinsRetido: string | null;
  valorCsllRetido: string | null;
  valorInssRetido: string | null;
  valorRetencoes: string | null;
  valorLiquido: string | null;
  descricaoServico: string | null;
  codigoServico: string | null;
  municipioServico: string | null;
  valorPrestacao: string | null;
  valorReceber: string | null;
  cfop: string | null;
}

/** Item da caixa de entrada: cabeçalho sem os XMLs, com categoria e valores do XML. */
export type ReceivedDocumentListItem = Omit<ReceivedDocument, 'xmlCompleto' | 'resumoXml'> & {
  categoria: CategoriaDfe;
  temXmlCompleto: boolean;
  valores: ValoresDocumento;
};

export interface ListReceivedDocumentsFilter {
  status?: ReceivedDocumentStatus;
  emitenteCnpj?: string;
  categoria?: CategoriaDfe;
  search?: string;
  from?: string;
  to?: string;
  limit?: number;
  offset?: number;
}

export interface ListReceivedDocumentsResponse {
  items: ReceivedDocumentListItem[];
  total: number;
  /** Quantos documentos de cada categoria passam pelos demais filtros (as abas). */
  porCategoria: Record<CategoriaDfe, number>;
}

function cabecalhos(companyId: string): Record<string, string> {
  const token = useAuthStore.getState().accessToken;
  return {
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    'X-Company-Id': companyId,
  };
}

async function mensagemDeErro(response: Response, padrao: string): Promise<string> {
  const corpo = (await response.json().catch(() => null)) as
    | { error?: { message?: string } }
    | null;
  return corpo?.error?.message ?? `${padrao} (HTTP ${response.status})`;
}

export async function listReceivedDocuments(
  filter: ListReceivedDocumentsFilter = {},
): Promise<ListReceivedDocumentsResponse> {
  const companyId = companyOrThrow();
  const params = new URLSearchParams();
  for (const [chave, valor] of Object.entries(filter)) {
    if (valor !== undefined && valor !== '' && valor !== null) params.set(chave, String(valor));
  }

  // O endpoint devolve { data, meta } — preciso do meta (total e abas), então fetch direto.
  const response = await fetch(`${env.apiBaseUrl}/fiscal/recebidos?${params.toString()}`, {
    headers: { 'Content-Type': 'application/json', ...cabecalhos(companyId) },
  });
  if (!response.ok) throw new Error(await mensagemDeErro(response, 'Falha ao listar notas'));
  const payload = (await response.json()) as {
    data: ReceivedDocumentListItem[];
    meta: { total: number; porCategoria: Record<CategoriaDfe, number> };
  };
  return { items: payload.data, total: payload.meta.total, porCategoria: payload.meta.porCategoria };
}

// ---------------------------------------------------------------------------
// Arquivos (XML, DANFE/DANFSe e lote .zip)
// ---------------------------------------------------------------------------

async function baixar(
  caminho: string,
  init: RequestInit,
  padrao: string,
): Promise<{ blob: Blob; nome: string }> {
  const companyId = companyOrThrow();
  const response = await fetch(`${env.apiBaseUrl}${caminho}`, {
    ...init,
    headers: { ...(init.headers ?? {}), ...cabecalhos(companyId) },
  });
  if (!response.ok) throw new Error(await mensagemDeErro(response, padrao));
  const disposition = response.headers.get('Content-Disposition') ?? '';
  const nome = disposition.match(/filename="([^"]+)"/)?.[1] ?? 'arquivo';
  return { blob: await response.blob(), nome };
}

function salvar(blob: Blob, nome: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nome;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Baixa o XML completo da nota recebida. */
export async function baixarXmlRecebido(id: string): Promise<void> {
  const { blob, nome } = await baixar(`/fiscal/recebidos/${id}/xml`, {}, 'Falha ao baixar o XML');
  salvar(blob, nome);
}

/**
 * Abre o PDF (DANFE da NF-e / DANFSe da NFS-e) numa nova aba. A aba é aberta antes do
 * fetch — depois dele o navegador trataria como pop-up; se mesmo assim for bloqueada,
 * o PDF é baixado.
 */
export async function abrirPdfRecebido(id: string): Promise<void> {
  const aba = window.open('', '_blank');
  try {
    const { blob, nome } = await baixar(`/fiscal/recebidos/${id}/pdf`, {}, 'Falha ao gerar o PDF');
    if (aba) {
      aba.location.href = URL.createObjectURL(blob);
      aba.document.title = nome;
    } else {
      salvar(blob, nome);
    }
  } catch (err) {
    aba?.close();
    throw err;
  }
}

export type ConteudoLote = 'xml' | 'pdf' | 'ambos';

/** Baixa vários documentos num .zip (XML, PDF ou os dois). */
export async function baixarRecebidosLote(ids: string[], conteudo: ConteudoLote): Promise<void> {
  const { blob, nome } = await baixar(
    '/fiscal/recebidos/arquivos',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids, conteudo }),
    },
    'Falha ao montar o .zip',
  );
  salvar(blob, nome);
}

export interface DfeManifestationView {
  id: string;
  receivedDocumentId: string;
  tipo: TipoManifestacao;
  justificativa: string | null;
  dhEvento: string;
  status: string;
  protocolo: string | null;
  cStat: string | null;
  xMotivo: string | null;
  enviadoEm: string | null;
  retornoXml: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface GetReceivedDocumentResponse {
  document: ReceivedDocument;
  manifestations: DfeManifestationView[];
}

export async function getReceivedDocument(
  documentId: string,
): Promise<GetReceivedDocumentResponse> {
  return api<GetReceivedDocumentResponse>(`/fiscal/recebidos/${documentId}`, {
    method: 'GET',
    companyId: companyOrThrow(),
  });
}

/** nfe = SEFAZ (Distribuição DF-e); nfse = Portal Nacional da NFS-e (ADN). */
export type FonteRecepcao = 'nfe' | 'nfse';

export interface SyncRecebidosPayload {
  certificateVaultRef: string;
  maxIterations?: number;
  resetCursor?: boolean;
  fontes?: FonteRecepcao[];
}

export interface SyncFonteResultado {
  fonte: FonteRecepcao;
  consultada: boolean;
  erro: boolean;
  iterations: number;
  capturedDocs: number;
  finalCursor: string;
  lastCStat: string | null;
  xMotivo: string | null;
  mensagem: string;
  pausadaAte: string | null;
}

export interface SyncRecebidosResponse {
  iterations: number;
  capturedDocs: number;
  finalCursor: string;
  lastCStat: string | null;
  xMotivo: string | null;
  fontes: SyncFonteResultado[];
}

export async function syncRecebidos(
  payload: SyncRecebidosPayload,
): Promise<SyncRecebidosResponse> {
  return api<SyncRecebidosResponse>('/fiscal/recebidos/sync', {
    method: 'POST',
    body: payload,
    companyId: companyOrThrow(),
  });
}

export interface ImportXmlRecebidoPayload {
  arquivos: Array<{
    nome: string;
    xmlBase64: string;
  }>;
}

export interface ImportXmlRecebidoResponse {
  importados: number;
  duplicados: number;
  falhas: Array<{ nome: string; erro: string }>;
  avisos: Array<{ nome: string; chaveAcesso: string; aviso: string }>;
}

export async function importarXmlRecebido(
  payload: ImportXmlRecebidoPayload,
): Promise<ImportXmlRecebidoResponse> {
  return api<ImportXmlRecebidoResponse>('/fiscal/recebidos/import', {
    method: 'POST',
    body: payload,
    companyId: companyOrThrow(),
  });
}

export interface ManifestarPayload {
  tipo: TipoManifestacao;
  justificativa?: string;
  certificateVaultRef: string;
}

export interface ManifestarResponse {
  manifestation: {
    id: string;
    receivedDocumentId: string;
    tipo: TipoManifestacao;
    dhEvento: string;
    justificativa: string | null;
    status: string;
    protocolo: string | null;
    cStat: string | null;
    xMotivo: string | null;
    enviadoEm: string | null;
    retornoXml: string | null;
  };
  cStat: string | null;
  xMotivo: string | null;
  triggeredDownload: boolean;
}

export async function manifestarDocumento(
  documentId: string,
  payload: ManifestarPayload,
): Promise<ManifestarResponse> {
  return api<ManifestarResponse>(`/fiscal/recebidos/${documentId}/manifest`, {
    method: 'POST',
    body: payload,
    companyId: companyOrThrow(),
  });
}
