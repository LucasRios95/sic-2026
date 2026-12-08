import PdfPrinter from 'pdfmake';
import vfs from 'pdfmake/build/vfs_fonts';
import type { TDocumentDefinitions } from 'pdfmake/interfaces';

import { AppError } from '@shared/errors';

import { lerDocumentoAuxiliar } from './leitura';
import { NFSE_LOGO_PNG_BASE64 } from './nfseLogo';
import { definicaoDanfe } from './pdfDanfe';
import { definicaoDanfse } from './pdfDanfse';

/**
 * PDF do documento auxiliar (DANFE da NF-e ou DANFSe da NFS-e nacional) desenhado a
 * partir do XML guardado — para as notas RECEBIDAS, das quais só temos o XML (o DANFE
 * das notas que a empresa emite sai de `GenerateDanfeUseCase`, a partir do banco).
 *
 * Portado do Hub Contábil (p01-automacao-nfse: fiscal-core/documentoAuxiliar +
 * apps/api/plataforma/documentoAuxiliar), onde já roda em produção. A API de DANFSe do
 * ADN foi suspensa pela NT 008 SE/CGNFS-e: o documento auxiliar passou a ser
 * responsabilidade de cada sistema.
 */
export interface GeradorDocumentoAuxiliar {
  /** Lança 422 (`DOCUMENTO_AUXILIAR_INDISPONIVEL`) quando o XML não é NF-e nem NFS-e nacional. */
  gerar(xml: string, opcoes?: { cancelada?: boolean }): Promise<Buffer>;
}

const fontes = vfs as unknown as Record<string, string>;
const fonte = (nome: string): Buffer => Buffer.from(fontes[nome] ?? '', 'base64');

let printer: PdfPrinter | null = null;
function impressora(): PdfPrinter {
  printer ??= new PdfPrinter({
    Roboto: {
      normal: fonte('Roboto-Regular.ttf'),
      bold: fonte('Roboto-Medium.ttf'),
      italics: fonte('Roboto-Italic.ttf'),
      bolditalics: fonte('Roboto-MediumItalic.ttf'),
    },
  });
  return printer;
}

const logoNfse = Buffer.from(NFSE_LOGO_PNG_BASE64, 'base64');

function renderizar(definicao: TDocumentDefinitions): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    try {
      const pdf = impressora().createPdfKitDocument(definicao);
      const partes: Buffer[] = [];
      pdf.on('data', (p: Buffer) => partes.push(p));
      pdf.on('end', () => resolve(Buffer.concat(partes)));
      pdf.on('error', reject);
      pdf.end();
    } catch (e) {
      reject(e);
    }
  });
}

export class GeradorPdfDocumentoAuxiliar implements GeradorDocumentoAuxiliar {
  gerar(xml: string, opcoes: { cancelada?: boolean } = {}): Promise<Buffer> {
    const leitura = lerDocumentoAuxiliar(xml, opcoes);
    if (!leitura.ok) {
      return Promise.reject(new AppError(leitura.erro, 'DOCUMENTO_AUXILIAR_INDISPONIVEL', 422));
    }
    const { documento } = leitura;
    return renderizar(
      documento.tipo === 'danfse'
        ? definicaoDanfse(documento.dados, logoNfse)
        : definicaoDanfe(documento.dados),
    );
  }
}
