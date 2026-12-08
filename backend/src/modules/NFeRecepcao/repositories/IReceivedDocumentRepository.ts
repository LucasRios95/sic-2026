import { ReceivedDocument } from '../infra/typeorm/entities/ReceivedDocument';
import { OrigemCaptura, ReceivedDocumentStatus, TipoDFe } from '../domain/nfe-recepcao-enums';
import type { CategoriaDfe } from '../domain/valoresDocumento';

export interface UpsertReceivedDocumentData {
  companyId: string;
  tipo: TipoDFe;
  chaveAcesso?: string | null;
  numero?: string | null;
  serie?: string | null;
  emitenteCnpj: string;
  emitenteNome: string;
  emitenteUf?: string | null;
  dhEmissao: Date;
  valorTotal: string;
  nsu?: string | null;
  resumoXml?: string | null;
  xmlCompleto?: string | null;
  origemCaptura?: OrigemCaptura;
}

export interface ListReceivedDocumentsFilter {
  companyId: string;
  status?: ReceivedDocumentStatus;
  emitenteCnpj?: string;
  from?: Date;
  to?: Date;
  /** Mercadoria (NF-e), serviço (NFS-e), transporte (CT-e) ou outros. */
  categoria?: CategoriaDfe;
  /** Texto livre: nome ou CNPJ do emitente, número ou chave de acesso. */
  search?: string;
  limit?: number;
  offset?: number;
}

export interface IReceivedDocumentRepository {
  /**
   * Insere ou atualiza por (companyId, chaveAcesso). Quando a chave é nula (raro),
   * sempre insere (não há critério de unicidade — risco de duplicata aceito).
   */
  upsertByChave(data: UpsertReceivedDocumentData): Promise<ReceivedDocument>;

  findById(companyId: string, id: string): Promise<ReceivedDocument | null>;

  findByChave(companyId: string, chaveAcesso: string): Promise<ReceivedDocument | null>;

  list(filter: ListReceivedDocumentsFilter): Promise<{
    items: ReceivedDocument[];
    total: number;
  }>;

  /** Quantos documentos de cada tipo passam pelo filtro (ignora categoria, limit e offset). */
  contarPorTipo(
    filter: ListReceivedDocumentsFilter,
  ): Promise<Array<{ tipo: TipoDFe; total: number }>>;

  /** Documentos da empresa por id (os que não existem ou são de outra empresa ficam de fora). */
  findManyByIds(companyId: string, ids: string[]): Promise<ReceivedDocument[]>;

  /** Atualiza o XML completo após manifestação. */
  setXmlCompleto(id: string, xml: string): Promise<void>;

  update(id: string, patch: Partial<ReceivedDocument>): Promise<ReceivedDocument>;
}
