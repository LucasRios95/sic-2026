import { inject, injectable } from 'tsyringe';

import {
  CATEGORIA_POR_TIPO,
  CATEGORIAS_DFE,
  type CategoriaDfe,
  type ValoresDocumento,
  valoresDoDocumento,
} from '../../domain/valoresDocumento';
import { ReceivedDocument } from '../../infra/typeorm/entities/ReceivedDocument';
import {
  IReceivedDocumentRepository,
  ListReceivedDocumentsFilter,
} from '../../repositories/IReceivedDocumentRepository';

/**
 * Item da caixa de entrada: o cabeçalho do documento sem os XMLs (o completo de uma NF-e
 * grande passa de 100 KB — mandar 200 deles travava a tela) e com os valores lidos do XML.
 */
export type ReceivedDocumentListItem = Omit<
  ReceivedDocument,
  'xmlCompleto' | 'resumoXml' | 'ensureId'
> & {
  categoria: CategoriaDfe;
  temXmlCompleto: boolean;
  valores: ValoresDocumento;
};

export interface ListReceivedDocumentsResult {
  items: ReceivedDocumentListItem[];
  total: number;
  /** Quantos documentos de cada categoria passam pelos demais filtros (as abas). */
  porCategoria: Record<CategoriaDfe, number>;
}

@injectable()
export class ListReceivedDocumentsUseCase {
  constructor(
    @inject('ReceivedDocumentRepository')
    private readonly repo: IReceivedDocumentRepository,
  ) {}

  async execute(filter: ListReceivedDocumentsFilter): Promise<ListReceivedDocumentsResult> {
    const [{ items, total }, contagem] = await Promise.all([
      this.repo.list(filter),
      this.repo.contarPorTipo(filter),
    ]);

    const porCategoria = Object.fromEntries(CATEGORIAS_DFE.map((c) => [c, 0])) as Record<
      CategoriaDfe,
      number
    >;
    for (const { tipo, total: n } of contagem) porCategoria[CATEGORIA_POR_TIPO[tipo]] += n;

    return { items: items.map(paraItemDaLista), total, porCategoria };
  }
}

export function paraItemDaLista(doc: ReceivedDocument): ReceivedDocumentListItem {
  const { xmlCompleto, resumoXml: _resumo, ...cabecalho } = doc;
  return {
    ...cabecalho,
    categoria: CATEGORIA_POR_TIPO[doc.tipo],
    temXmlCompleto: !!xmlCompleto,
    valores: valoresDoDocumento(doc.tipo, xmlCompleto),
  };
}
