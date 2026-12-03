import https from 'node:https';
import { gunzipSync } from 'node:zlib';

import { inject, injectable } from 'tsyringe';

import { env } from '@config/env';
import { AmbienteSefaz } from '@modules/Companies/infra/typeorm/entities/Company';
import { NFeSigner } from '@modules/NFe/infra/signing/NFeSigner';
import { CertificateAccessor } from '@shared/container/providers/CertificateVault/CertificateAccessor';
import { IntegrationError } from '@shared/errors';
import { logger } from '@shared/logger';

/**
 * Distribuição de DF-e do ADN (Ambiente de Dados Nacional da NFS-e), API do contribuinte
 * com mTLS pelo A1 da empresa. Mesmo contrato que o Hub Contábil usa em produção:
 *
 *   GET {base}/DFe/{NSU}?cnpjConsulta={cnpj}&lote=true
 *   200 { StatusProcessamento, LoteDFe: [{ NSU, ChaveAcesso, TipoDocumento,
 *         ArquivoXml (GZip + Base64) }], Erros? }
 *
 * O fim da fila é `NENHUM_DOCUMENTO_LOCALIZADO`, lote vazio ou HTTP 404. O ADN devolve
 * as notas em que o CNPJ aparece (prestador, tomador ou intermediário) e os eventos delas.
 */

export const ADN_URLS: Record<AmbienteSefaz, string> = {
  [AmbienteSefaz.PRODUCAO]: 'https://adn.nfse.gov.br/contribuintes',
  [AmbienteSefaz.HOMOLOGACAO]: 'https://adn.producaorestrita.nfse.gov.br/contribuintes',
};

export interface AdnDocumento {
  nsu: string;
  chaveAcesso: string | null;
  /** 'NFSE' para nota; eventos (cancelamento etc.) vêm com outro tipo. */
  tipoDocumento: string;
  xml: string;
}

export interface AdnPagina {
  documentos: AdnDocumento[];
  /** Maior NSU da página: o cursor salvo depois de gravar os documentos. */
  ultimoNsu: string;
}

interface RespostaHttp {
  status: number;
  corpo: string;
}

interface LoteAdn {
  StatusProcessamento?: string;
  LoteDFe?: Array<{
    NSU?: number | string;
    ChaveAcesso?: string | null;
    TipoDocumento?: string;
    ArquivoXml?: string;
  }> | null;
  Erros?: Array<{ Codigo?: string; Descricao?: string }> | null;
}

export type RequisitarAdn = (
  url: string,
  agente: https.Agent,
  timeoutMs: number,
) => Promise<RespostaHttp>;

export const requisitarHttps: RequisitarAdn = (url, agente, timeoutMs) =>
  new Promise((resolve, reject) => {
    const req = https.get(
      url,
      { agent: agente, headers: { Accept: 'application/json' } },
      (res) => {
        const partes: Buffer[] = [];
        res.on('data', (p: Buffer) => partes.push(p));
        res.on('end', () =>
          resolve({ status: res.statusCode ?? 0, corpo: Buffer.concat(partes).toString('utf8') }),
        );
        res.on('error', reject);
      },
    );
    req.setTimeout(timeoutMs, () =>
      req.destroy(Object.assign(new Error(`timeout de ${timeoutMs} ms`), { code: 'ETIMEDOUT' })),
    );
    req.on('error', reject);
  });

const ERRO_TLS = /CERT|SSL|TLS|ALERT|HANDSHAKE|mac verify/i;

/** Resposta que vale tentar de novo: limite de taxa ou erro do servidor do ADN. */
const statusTransitorio = (status: number): boolean => status === 429 || status >= 500;

/** Falha de transporte que vale tentar de novo: rede/timeout, não handshake recusado. */
function falhaTransitoria(err: unknown): boolean {
  const e = err as NodeJS.ErrnoException;
  return !ERRO_TLS.test(`${e?.code ?? ''} ${e?.message ?? String(err)}`);
}

const espera = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

@injectable()
export class AdnDistribuicaoService {
  /** Transporte HTTP; trocado nos testes. */
  requisitar: RequisitarAdn = requisitarHttps;

  /**
   * Esperas antes de cada nova tentativa da mesma página (ms). O ADN oscila: conexão
   * derrubada, timeout, 429 e 5xx esporádicos. Sem repetir, a busca inteira falhava
   * por um soluço. A consulta é um GET e o cursor só anda depois de gravar a página,
   * então repetir é seguro. Trocado nos testes.
   */
  esperasEntreTentativas: number[] = [2_000, 5_000];

  constructor(
    @inject(CertificateAccessor)
    private readonly certAccessor: CertificateAccessor,
  ) {}

  /**
   * Percorre a fila do ADN a partir de `aPartirDoNsu` (inclusive), uma página por vez,
   * até o fim da fila ou `maxPaginas`. Quem consome grava e salva o cursor a cada página,
   * então uma falha no meio não perde o que já foi baixado.
   */
  async *paginas(input: {
    companyId: string;
    ambiente: AmbienteSefaz;
    cnpj: string;
    aPartirDoNsu: bigint;
    certificateVaultRef: string;
    maxPaginas: number;
  }): AsyncGenerator<AdnPagina> {
    const base = (env.ADN_BASE_URL || ADN_URLS[input.ambiente]).replace(/\/+$/, '');
    const cert = await this.certAccessor.retrieve(input.companyId, input.certificateVaultRef);
    const { privateKeyPem, certificatePem } = NFeSigner.extractPemFromPkcs12(
      cert.content,
      cert.password,
    );
    const agente = new https.Agent({ cert: certificatePem, key: privateKeyPem, keepAlive: true });
    const cnpj = input.cnpj.replace(/\D/g, '');

    try {
      let nsu = input.aPartirDoNsu;
      for (let pagina = 0; pagina < input.maxPaginas; pagina++) {
        const url = `${base}/DFe/${nsu.toString()}?cnpjConsulta=${encodeURIComponent(cnpj)}&lote=true`;
        const resposta = await this.requisitarComNovaTentativa(url, agente, input.companyId);

        if (resposta.status === 401 || resposta.status === 403) {
          throw new IntegrationError(
            `Portal Nacional recusou o certificado (HTTP ${resposta.status}): confira se o A1 é desta empresa.`,
            'ADN_AUTH',
          );
        }
        if (resposta.status === 404) return;
        if (resposta.status < 200 || resposta.status >= 300) {
          const tentativas = this.esperasEntreTentativas.length + 1;
          throw new IntegrationError(
            statusTransitorio(resposta.status)
              ? `Portal Nacional instável (HTTP ${resposta.status} em ${tentativas} tentativas). Tente de novo em alguns minutos.`
              : `Portal Nacional respondeu HTTP ${resposta.status}. Tente de novo em alguns minutos.`,
            'ADN_HTTP',
            { status: resposta.status },
          );
        }

        const documentos = lerLote(resposta.corpo);
        if (documentos.length === 0) return;
        const maior = documentos.reduce((m, d) => (BigInt(d.nsu) > m ? BigInt(d.nsu) : m), nsu);
        yield { documentos, ultimoNsu: maior.toString() };
        if (maior < nsu) return; // proteção contra laço se o NSU não avançar
        nsu = maior + 1n;
      }
    } finally {
      agente.destroy();
    }
  }

  /**
   * Uma página com até `esperasEntreTentativas.length` novas tentativas para falha
   * transitória (rede, timeout, 429, 5xx). Handshake recusado e 401/403 não são
   * repetidos: tentar de novo não muda o certificado.
   */
  private async requisitarComNovaTentativa(
    url: string,
    agente: https.Agent,
    companyId: string,
  ): Promise<RespostaHttp> {
    const total = this.esperasEntreTentativas.length + 1;
    for (let tentativa = 1; ; tentativa++) {
      let resposta: RespostaHttp | null = null;
      let falha: unknown = null;
      try {
        resposta = await this.requisitar(url, agente, env.ADN_TIMEOUT_MS);
      } catch (err) {
        falha = err;
      }

      const transitoria = resposta ? statusTransitorio(resposta.status) : falhaTransitoria(falha);
      if (resposta && !transitoria) return resposta;

      const detalhe = resposta
        ? `HTTP ${resposta.status}`
        : `${(falha as NodeJS.ErrnoException)?.code ?? ''} ${(falha as Error)?.message ?? String(falha)}`.trim();
      const ultima = !transitoria || tentativa >= total;
      logger.warn(
        { companyId, url, tentativa, total, detalhe, desiste: ultima },
        'Falha na consulta ao Portal Nacional (ADN)',
      );

      if (ultima) {
        if (resposta) return resposta; // 429/5xx persistente: quem chama monta a mensagem
        throw traduzirFalha(falha, transitoria ? total : 1);
      }
      await espera(this.esperasEntreTentativas[tentativa - 1]);
    }
  }
}

export function lerLote(corpo: string): AdnDocumento[] {
  let lote: LoteAdn;
  try {
    lote = JSON.parse(corpo) as LoteAdn;
  } catch {
    throw new IntegrationError('Resposta do Portal Nacional não é JSON', 'ADN_RESPOSTA_INVALIDA');
  }
  if (lote.StatusProcessamento === 'NENHUM_DOCUMENTO_LOCALIZADO') return [];
  if (lote.StatusProcessamento === 'REJEICAO') {
    const motivo = (lote.Erros ?? [])
      .map((e) => `${e.Codigo ?? ''} ${e.Descricao ?? ''}`.trim())
      .filter(Boolean)
      .join('; ');
    throw new IntegrationError(
      `Portal Nacional rejeitou a consulta: ${motivo || 'sem detalhe'}`,
      'ADN_REJEICAO',
    );
  }
  return (lote.LoteDFe ?? [])
    .filter((item) => item.NSU !== undefined && item.NSU !== null && /^\d+$/.test(String(item.NSU)))
    .map((item) => ({
      nsu: String(item.NSU),
      chaveAcesso: item.ChaveAcesso ?? null,
      tipoDocumento: item.TipoDocumento ?? 'NFSE',
      xml: item.ArquivoXml
        ? gunzipSync(Buffer.from(item.ArquivoXml, 'base64')).toString('utf8')
        : '',
    }));
}

function traduzirFalha(err: unknown, tentativas = 1): IntegrationError {
  const e = err as NodeJS.ErrnoException;
  const detalhe = `${e?.code ?? ''} ${e?.message ?? String(err)}`.trim();
  if (ERRO_TLS.test(detalhe)) {
    return new IntegrationError(
      `Portal Nacional recusou o handshake com o certificado: ${detalhe}`,
      'ADN_AUTH',
    );
  }
  const sufixo = tentativas > 1 ? ` (${tentativas} tentativas)` : '';
  return new IntegrationError(
    `Falha de comunicação com o Portal Nacional${sufixo}: ${detalhe}`,
    'ADN_REDE',
  );
}
