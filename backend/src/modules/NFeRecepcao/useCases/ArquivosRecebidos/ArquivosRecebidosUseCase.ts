import JSZip from 'jszip';
import { inject, injectable } from 'tsyringe';

import { AppError, NotFoundError } from '@shared/errors';
import {
  type GeradorDocumentoAuxiliar,
  GeradorPdfDocumentoAuxiliar,
} from '@shared/documentoAuxiliar/GeradorDocumentoAuxiliar';

import { TipoDFe } from '../../domain/nfe-recepcao-enums';
import { ReceivedDocument } from '../../infra/typeorm/entities/ReceivedDocument';
import { IReceivedDocumentRepository } from '../../repositories/IReceivedDocumentRepository';

export interface Arquivo {
  nome: string;
  tipoConteudo: string;
  conteudo: Buffer;
}

export type ConteudoLote = 'xml' | 'pdf' | 'ambos';

/** PDF é desenhado na hora: um lote grande demais seguraria a requisição por minutos. */
export const MAX_PDFS_LOTE = 100;

const PREFIXO: Partial<Record<TipoDFe, string>> = {
  [TipoDFe.NFE_55]: 'NFe',
  [TipoDFe.NFCE_65]: 'NFCe',
  [TipoDFe.NFSE_NACIONAL]: 'NFSe',
  [TipoDFe.NFSE_MUNICIPAL]: 'NFSe',
  [TipoDFe.CTE_57]: 'CTe',
  [TipoDFe.CTE_67_OS]: 'CTeOS',
};

/** Tipos com documento auxiliar desenhável do XML (DANFE / DANFSe). */
const TEM_PDF = new Set<TipoDFe>([TipoDFe.NFE_55, TipoDFe.NFCE_65, TipoDFe.NFSE_NACIONAL]);

export function temPdf(tipo: TipoDFe): boolean {
  return TEM_PDF.has(tipo);
}

/** "NFe-1234-12345678000190": tipo, número e CNPJ do emitente (sem número, a chave). */
export function nomeBase(doc: ReceivedDocument): string {
  const prefixo = PREFIXO[doc.tipo] ?? doc.tipo;
  const numero = doc.numero?.replace(/[^\w-]/g, '') || doc.chaveAcesso || doc.id;
  return `${prefixo}-${numero}-${doc.emitenteCnpj}`;
}

/**
 * Arquivos das notas recebidas: o XML guardado e o PDF (DANFE da NF-e, DANFSe da NFS-e
 * nacional) desenhado a partir dele — da nota recebida não há outro lugar de onde tirar o
 * PDF. Só o XML COMPLETO serve: o resumo que a SEFAZ manda antes da manifestação não é
 * documento fiscal.
 */
@injectable()
export class ArquivosRecebidosUseCase {
  private readonly gerador: GeradorDocumentoAuxiliar = new GeradorPdfDocumentoAuxiliar();

  constructor(
    @inject('ReceivedDocumentRepository')
    private readonly repo: IReceivedDocumentRepository,
  ) {}

  async xml(companyId: string, id: string): Promise<Arquivo> {
    const doc = await this.documento(companyId, id);
    return {
      nome: `${nomeBase(doc)}.xml`,
      tipoConteudo: 'application/xml; charset=utf-8',
      conteudo: Buffer.from(xmlObrigatorio(doc), 'utf8'),
    };
  }

  async pdf(companyId: string, id: string): Promise<Arquivo> {
    const doc = await this.documento(companyId, id);
    if (!temPdf(doc.tipo)) {
      throw new AppError(semPdf(doc.tipo), 'DOCUMENTO_AUXILIAR_INDISPONIVEL', 422);
    }
    return {
      nome: `${nomeBase(doc)}.pdf`,
      tipoConteudo: 'application/pdf',
      conteudo: await this.gerador.gerar(xmlObrigatorio(doc)),
    };
  }

  /**
   * Vários documentos num .zip. Nota sem XML completo ou sem PDF possível não derruba o
   * lote: vai listada em LEIA-ME.txt.
   */
  async lote(companyId: string, ids: string[], conteudo: ConteudoLote): Promise<Arquivo> {
    const docs = await this.repo.findManyByIds(companyId, Array.from(new Set(ids)));
    if (docs.length === 0) throw new NotFoundError('Nenhum documento encontrado');
    if (conteudo !== 'xml' && docs.length > MAX_PDFS_LOTE) {
      throw new AppError(
        `Para PDF, escolha no máximo ${MAX_PDFS_LOTE} notas por vez (escolhidas: ${docs.length}). Só XML não tem esse limite.`,
        'LOTE_PDF_GRANDE',
        422,
      );
    }

    const zip = new JSZip();
    const falhas: string[] = [];
    for (const doc of docs) {
      const base = nomeBase(doc);
      if (!doc.xmlCompleto) {
        falhas.push(
          `${base}: só temos o resumo da SEFAZ (manifeste a ciência para baixar o XML completo).`,
        );
        continue;
      }
      if (conteudo !== 'pdf') zip.file(`${base}.xml`, doc.xmlCompleto);
      if (conteudo === 'xml') continue;
      if (!temPdf(doc.tipo)) {
        falhas.push(`${base}: ${semPdf(doc.tipo)}`);
        continue;
      }
      try {
        zip.file(`${base}.pdf`, await this.gerador.gerar(doc.xmlCompleto));
      } catch (err) {
        falhas.push(`${base}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (falhas.length > 0) {
      zip.file('LEIA-ME.txt', `Arquivos que ficaram de fora:\r\n\r\n${falhas.join('\r\n')}\r\n`);
    }

    const prefixo = { xml: 'xmls', pdf: 'pdfs', ambos: 'xmls-e-pdfs' }[conteudo];
    return {
      nome: `${prefixo}-recebidos-${new Date().toISOString().slice(0, 10)}.zip`,
      tipoConteudo: 'application/zip',
      conteudo: await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }),
    };
  }

  private async documento(companyId: string, id: string): Promise<ReceivedDocument> {
    const doc = await this.repo.findById(companyId, id);
    if (!doc) throw new NotFoundError('Documento recebido não encontrado');
    return doc;
  }
}

function xmlObrigatorio(doc: ReceivedDocument): string {
  if (doc.xmlCompleto) return doc.xmlCompleto;
  throw new NotFoundError(
    'Só temos o resumo desta nota. Manifeste a ciência da operação para a SEFAZ liberar o XML completo, ou importe o XML.',
  );
}

function semPdf(tipo: TipoDFe): string {
  if (tipo === TipoDFe.NFSE_MUNICIPAL) {
    return 'NFS-e municipal não tem DANFSe padronizado: baixe o PDF no portal da prefeitura.';
  }
  return 'Este tipo de documento não tem PDF gerado pelo sistema; baixe o XML.';
}
