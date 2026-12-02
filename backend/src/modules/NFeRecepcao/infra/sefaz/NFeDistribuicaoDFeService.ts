import { XMLParser } from 'fast-xml-parser';
import { inject, injectable } from 'tsyringe';

import { AmbienteSefaz } from '@modules/Companies/infra/typeorm/entities/Company';
import { UF_CODIGO } from '@modules/NFe/domain/nfe-enums';
import { SefazSoapClient } from '@modules/NFe/infra/sefaz/SefazSoapClient';
import { IntegrationError } from '@shared/errors';
import { logger } from '@shared/logger';

import { decodeDocZip, DocZipRaw } from './sefazPayload';

export interface DistribuicaoResult {
  cStat: string | null;
  xMotivo: string | null;
  /**
   * `ultNSU` da resposta: último NSU PESQUISADO nesta consulta. É o cursor da próxima
   * chamada (NT 2014.002) — avançar para outro valor pula documentos.
   */
  ultNSU: string | null;
  /** `maxNSU` da resposta: maior NSU existente no Ambiente Nacional para o CNPJ. */
  maxNSU: string | null;
  documentos: DocZipRaw[];
}

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  removeNSPrefix: true,
  parseTagValue: false,
});

/**
 * Service que orquestra a chamada ao `nfeDistribuicaoDFe` (ambiente nacional da SEFAZ).
 * Composição do body, transmissão via `SefazSoapClient` (com mTLS), parsing do retorno
 * e descompactação dos `docZip` ficam tudo aqui.
 *
 * Limitações por chamada (impostas pela SEFAZ):
 *  - Máximo 50 docZip por resposta.
 *  - Enquanto `ultNSU` < `maxNSU` ainda há documentos: o caller chama de novo a partir
 *    do `ultNSU` devolvido. Com `ultNSU` = `maxNSU` (ou cStat 137) a fila acabou e a
 *    próxima consulta só depois de 1 h.
 */
@injectable()
export class NFeDistribuicaoDFeService {
  constructor(
    @inject(SefazSoapClient)
    private readonly soap: SefazSoapClient,
  ) {}

  /**
   * Consulta lote por NSU. Quando `ultNSU` é informado, pede a partir desse NSU + 1;
   * sem ele, faz consulta inicial pegando os primeiros 50 documentos.
   */
  async consultarPorNSU(input: {
    companyId: string;
    ambiente: AmbienteSefaz;
    ufEmitente: string;
    cnpjEmpresa: string;
    ultNSU: string;
    certificateVaultRef: string;
  }): Promise<DistribuicaoResult> {
    const cUFAutor = UF_CODIGO[input.ufEmitente];
    if (!cUFAutor) {
      throw new IntegrationError(
        `UF da empresa (${input.ufEmitente || 'vazia'}) inválida para a Distribuição DF-e`,
        'SEFAZ_DISTDFE_UF_INVALIDA',
      );
    }
    const body = this.buildBody({
      ambiente: input.ambiente,
      cUFAutor,
      cnpjEmpresa: input.cnpjEmpresa,
      ultNSU: input.ultNSU,
    });

    const result = await this.soap.call({
      companyId: input.companyId,
      uf: input.ufEmitente, // Distribuição vai pelo ambiente nacional; UF aqui é só para tabela
      ambiente: input.ambiente,
      service: 'NFeDistribuicaoDFe',
      bodyXml: body,
      certificateVaultRef: input.certificateVaultRef,
    });

    return this.parseRetorno(result.responseXml ?? '');
  }

  private buildBody(input: {
    ambiente: AmbienteSefaz;
    cUFAutor: string;
    cnpjEmpresa: string;
    ultNSU: string;
  }): string {
    const tpAmb = input.ambiente === AmbienteSefaz.PRODUCAO ? '1' : '2';
    // cUFAutor = código IBGE da UF do interessado (a empresa), como no Hub, que funciona.
    // O 91 (Ambiente Nacional) que ia aqui não é a UF do autor da consulta.
    return [
      '<distDFeInt xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.01">',
      `<tpAmb>${tpAmb}</tpAmb>`,
      `<cUFAutor>${input.cUFAutor}</cUFAutor>`,
      `<CNPJ>${input.cnpjEmpresa.replace(/\D/g, '')}</CNPJ>`,
      '<distNSU>',
      `<ultNSU>${input.ultNSU.padStart(15, '0')}</ultNSU>`,
      '</distNSU>',
      '</distDFeInt>',
    ].join('');
  }

  /**
   * Extrai do XML de retorno: cStat, ultNSU/maxNSU e a lista de docZip já descompactados.
   * Tolerante a ausências (SEFAZ devolve cStat 138 "sem novidades" sem `docZip`).
   */
  private parseRetorno(responseXml: string): DistribuicaoResult {
    const parsed = responseXml
      ? (xmlParser.parse(responseXml) as Record<string, unknown>)
      : {};
    const root = asRecord(findRecursive(parsed, 'retDistDFeInt'));
    if (!root) {
      // Sem retDistDFeInt não houve resposta da SEFAZ (fault SOAP, página de erro, corpo
      // vazio). Antes isso virava "0 documentos" silencioso e parecia que estava tudo ok.
      const fault = findRecursive(parsed, 'Text') ?? findRecursive(parsed, 'faultstring');
      throw new IntegrationError(
        `Resposta inesperada da Distribuição DF-e${fault ? `: ${String(fault)}` : ''}`,
        'SEFAZ_DISTDFE_RESPOSTA_INVALIDA',
      );
    }

    const cStat = stringField(root, 'cStat');
    const xMotivo = stringField(root, 'xMotivo');
    const ultNSU = stringField(root, 'ultNSU');
    const maxNSU = stringField(root, 'maxNSU');

    const loteRaw = findRecursive(root, 'loteDistDFeInt');
    if (!loteRaw) {
      return { cStat, xMotivo, ultNSU, maxNSU, documentos: [] };
    }

    const lote = asRecord(loteRaw);
    const docZipRaw = lote?.docZip;
    const docZipArray = Array.isArray(docZipRaw) ? docZipRaw : docZipRaw ? [docZipRaw] : [];

    const documentos: DocZipRaw[] = [];
    for (const item of docZipArray) {
      const obj = asRecord(item);
      if (!obj) continue;
      const content = String(obj['#text'] ?? '');
      const nsu = String(obj['@NSU'] ?? '');
      // "resNFe_v1.01.xsd" → "resNFe"; "procNFe_v4.00.xsd" → "procNFe".
      const schema = String(obj['@schema'] ?? '').split('_')[0];
      if (!content || !nsu) continue;
      try {
        documentos.push(decodeDocZip({ nsu, schema, base64Content: content }));
      } catch (err) {
        // Documento corrompido: pula. O cursor não pode parar por causa disso.
        logger.warn({ err, nsu, schema }, 'Falha ao decodificar docZip da Distribuição DF-e');
      }
    }

    return { cStat, xMotivo, ultNSU, maxNSU, documentos };
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
}

function stringField(obj: Record<string, unknown>, key: string): string | null {
  return key in obj && obj[key] !== undefined && obj[key] !== null ? String(obj[key]) : null;
}

function findRecursive(obj: unknown, key: string): unknown {
  if (!obj || typeof obj !== 'object') return null;
  const o = obj as Record<string, unknown>;
  if (key in o) return o[key];
  for (const value of Object.values(o)) {
    const found = findRecursive(value, key);
    if (found !== null) return found;
  }
  return null;
}
