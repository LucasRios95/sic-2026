import { encontrar, lerXml, XmlMalFormado } from './elemento';
import { lerDanfe, type DadosDanfe } from './leituraDanfe';
import { lerDanfse, type DadosDanfse } from './leituraDanfse';

export * from './leituraDanfse';
export * from './leituraDanfe';
export { nomeMunicipio } from './formatos';

export type DocumentoAuxiliar = { tipo: 'danfse'; dados: DadosDanfse } | { tipo: 'danfe'; dados: DadosDanfe };

export type LeituraDocumentoAuxiliar = { ok: true; documento: DocumentoAuxiliar } | { ok: false; erro: string };

/** Escolhe o documento auxiliar pelo próprio XML: NFS-e nacional → DANFSe; NF-e → DANFE. */
export function lerDocumentoAuxiliar(xml: string, opcoes: { cancelada?: boolean } = {}): LeituraDocumentoAuxiliar {
  try {
    const raiz = lerXml(xml);
    if (encontrar(raiz, './/infNFSe')) {
      const r = lerDanfse(raiz, opcoes);
      return r.ok ? { ok: true, documento: { tipo: 'danfse', dados: r.dados } } : r;
    }
    if (encontrar(raiz, './/infNFe')) {
      const r = lerDanfe(raiz, opcoes);
      return r.ok ? { ok: true, documento: { tipo: 'danfe', dados: r.dados } } : r;
    }
    return { ok: false, erro: 'O XML não é de NF-e nem de NFS-e de padrão nacional: não há documento auxiliar para gerar.' };
  } catch (e) {
    return { ok: false, erro: e instanceof XmlMalFormado ? `XML mal formado: ${e.message}` : `Não consegui abrir o XML (${String(e)})` };
  }
}
