import { inject, injectable } from 'tsyringe';

import { AuditService } from '@modules/Auditoria/AuditService';
import { Company } from '@modules/Companies/infra/typeorm/entities/Company';
import { ICompanyRepository } from '@modules/Companies/repositories/ICompanyRepository';
import { NotificationService } from '@modules/Notifications/NotificationService';
import { BusinessRuleError, NotFoundError } from '@shared/errors';
import { logger } from '@shared/logger';

import { OrigemCaptura, TipoDFe } from '../../domain/nfe-recepcao-enums';
import { AdnDistribuicaoService } from '../../infra/adn/AdnDistribuicaoService';
import { ehNfseNacional, parseNfseNacional } from '../../infra/adn/nfseNacionalParser';
import { NFeDistribuicaoDFeService } from '../../infra/sefaz/NFeDistribuicaoDFeService';
import { parseReceivedXml } from '../../infra/sefaz/receivedXmlParsers';
import { parseResumoNFe } from '../../infra/sefaz/sefazPayload';
import { NsuCursor } from '../../infra/typeorm/entities/NsuCursor';
import { INsuCursorRepository } from '../../repositories/INsuCursorRepository';
import { IReceivedDocumentRepository } from '../../repositories/IReceivedDocumentRepository';

/** `nfe` = NF-e pela Distribuição DF-e da SEFAZ; `nfse` = NFS-e pelo ADN (Portal Nacional). */
export type FonteRecepcao = 'nfe' | 'nfse';

export const FONTES_RECEPCAO: FonteRecepcao[] = ['nfe', 'nfse'];

interface IRequest {
  companyId: string;
  certificateVaultRef: string;
  /** Máximo de consultas por fonte nesta execução. Default 10 (até 50 docs cada). */
  maxIterations?: number;
  /** Reinicia o NSU para 0 antes da consulta (reconsulta tudo o que a fonte ainda guarda). */
  resetCursor?: boolean;
  /** Fontes a consultar. Default: todas. */
  fontes?: FonteRecepcao[];
}

export interface FonteResultado {
  fonte: FonteRecepcao;
  /** false quando a fonte nem foi chamada (pausa da SEFAZ). */
  consultada: boolean;
  /** true quando a consulta falhou (certificado, rede, rejeição). */
  erro: boolean;
  iterations: number;
  capturedDocs: number;
  finalCursor: string;
  lastCStat: string | null;
  xMotivo: string | null;
  /** Frase pronta para a tela. */
  mensagem: string;
  /** ISO: até quando a SEFAZ não aceita nova consulta desta empresa. */
  pausadaAte: string | null;
}

interface IResponse {
  /** Soma das fontes. */
  iterations: number;
  capturedDocs: number;
  /** Campos da NF-e, mantidos por compatibilidade com a tela e o agendador. */
  finalCursor: string;
  lastCStat: string | null;
  xMotivo: string | null;
  fontes: FonteResultado[];
}

/** Resultado de gravar um documento do lote. */
type Gravacao = 'gravado' | 'ignorado';

export const ORIGEM_NSU_NFE = 'sefaz_nfe_cte';
export const ORIGEM_NSU_NFSE = 'adn_nfse';

/** NT 2014.002: depois do 137, do 656 e do fim da fila, nova consulta só após 1 h. */
const PAUSA_SEFAZ_MS = 60 * 60 * 1000;

/**
 * Sincroniza os documentos recebidos pela empresa (PRD ENT-02):
 *
 *  NF-e — Distribuição DF-e da SEFAZ (Ambiente Nacional), por NSU:
 *   - O cursor é o `ultNSU` devolvido (último NSU pesquisado). Avançar para o `maxNSU`,
 *     como era feito, pulava todos os documentos entre os dois.
 *   - 138: grava resumos (resNFe) e XMLs completos (procNFe, liberados após a ciência).
 *   - 137 (nada novo), 656 (consumo indevido) e `ultNSU` = `maxNSU` (fim da fila): pausa a
 *     fonte por 1 h. Consultar antes disso é o que gera o 656 e bloqueia o CNPJ.
 *
 *  NFS-e — ADN do Portal Nacional, por NSU (mesmo contrato do Hub Contábil):
 *   - Grava as notas em que a empresa é TOMADORA. As que ela emitiu (prestadora) e os
 *     eventos são ignorados — esta é a caixa de entrada.
 *
 * Cada fonte roda isolada: erro em uma não impede a outra. Re-execução é segura
 * (`upsertByChave` não duplica).
 */
@injectable()
export class SincronizarRecebidosUseCase {
  constructor(
    @inject('CompanyRepository')
    private readonly companyRepository: ICompanyRepository,

    @inject('NsuCursorRepository')
    private readonly cursorRepository: INsuCursorRepository,

    @inject('ReceivedDocumentRepository')
    private readonly documentRepository: IReceivedDocumentRepository,

    @inject(NFeDistribuicaoDFeService)
    private readonly distribService: NFeDistribuicaoDFeService,

    @inject(AdnDistribuicaoService)
    private readonly adnService: AdnDistribuicaoService,

    @inject(AuditService)
    private readonly audit: AuditService,

    @inject(NotificationService)
    private readonly notifications: NotificationService,
  ) {}

  async execute(request: IRequest): Promise<IResponse> {
    const company = await this.companyRepository.findById(request.companyId);
    if (!company) throw new NotFoundError('Empresa não encontrada');
    if (!company.cnpj) {
      throw new BusinessRuleError('Empresa sem CNPJ cadastrado', 'COMPANY_MISSING_CNPJ');
    }

    const fontes = request.fontes?.length ? request.fontes : FONTES_RECEPCAO;
    const resultados: FonteResultado[] = [];
    for (const fonte of fontes) {
      const rodar = fonte === 'nfe' ? this.sincronizarNfe : this.sincronizarNfse;
      try {
        resultados.push(await rodar.call(this, company, request));
      } catch (err) {
        logger.warn({ err, companyId: company.id, fonte }, 'Falha na recepção de documentos');
        resultados.push({
          ...vazio(fonte),
          consultada: true,
          erro: true,
          mensagem: err instanceof Error ? err.message : 'Falha desconhecida na consulta',
        });
      }
    }

    const nfe = resultados.find((r) => r.fonte === 'nfe');
    const capturedDocs = resultados.reduce((s, r) => s + r.capturedDocs, 0);
    const response: IResponse = {
      iterations: resultados.reduce((s, r) => s + r.iterations, 0),
      capturedDocs,
      finalCursor: nfe?.finalCursor ?? '0',
      lastCStat: nfe?.lastCStat ?? null,
      xMotivo: nfe?.xMotivo ?? null,
      fontes: resultados,
    };

    await this.audit.record({
      action: 'recepcao.sync',
      entityType: 'company',
      entityId: company.id,
      payload: { ...response, resetCursor: request.resetCursor === true },
    });

    if (capturedDocs > 0) {
      await this.notifications.info({
        companyId: company.id,
        category: 'recepcao.new-documents',
        title: `${capturedDocs} documento(s) recebido(s)`,
        message: 'Novos documentos fiscais de entrada no inbox.',
        link: '/fiscal/recebidos',
      });
    }

    return response;
  }

  // ---------------------------------------------------------------- NF-e (SEFAZ)

  private async sincronizarNfe(company: Company, request: IRequest): Promise<FonteResultado> {
    const out = vazio('nfe');
    const cursor = await this.prepararCursor(company.id, ORIGEM_NSU_NFE, request.resetCursor);

    if (cursor.pausedUntil && cursor.pausedUntil > new Date()) {
      return {
        ...out,
        consultada: false,
        finalCursor: cursor.cursorValue,
        lastCStat: cursor.lastCStat ?? null,
        pausadaAte: cursor.pausedUntil.toISOString(),
        mensagem: `A SEFAZ só aceita nova consulta às ${hora(cursor.pausedUntil)} (1 h após a última consulta sem novidades).`,
      };
    }

    const cnpjEmpresa = soDigitos(company.cnpj);
    const nsu = toBigInt(cursor.cursorValue);
    const maxIterations = request.maxIterations ?? 10;
    const pausar = () => new Date(Date.now() + PAUSA_SEFAZ_MS);

    try {
      await this.consultarFilaNfe(
        company,
        request,
        cursor,
        out,
        nsu,
        pausar,
        cnpjEmpresa,
        maxIterations,
      );
    } catch (err) {
      falhaParcial(out, err, 'NF-e');
    }
    if (!out.mensagem) {
      out.mensagem = `${out.capturedDocs} NF-e baixada(s) da SEFAZ.`;
    }
    return out;
  }

  private async consultarFilaNfe(
    company: Company,
    request: IRequest,
    cursor: NsuCursor,
    out: FonteResultado,
    nsuInicial: bigint,
    pausar: () => Date,
    cnpjEmpresa: string,
    maxIterations: number,
  ): Promise<void> {
    let nsu = nsuInicial;
    out.finalCursor = nsu.toString();
    while (out.iterations < maxIterations) {
      const r = await this.distribService.consultarPorNSU({
        companyId: company.id,
        ambiente: company.ambienteSefaz,
        ufEmitente: company.uf,
        cnpjEmpresa: company.cnpj,
        ultNSU: nsu.toString(),
        certificateVaultRef: request.certificateVaultRef,
      });
      out.iterations += 1;
      out.lastCStat = r.cStat;
      out.xMotivo = r.xMotivo;

      if (r.cStat === '656') {
        const ate = pausar();
        await this.cursorRepository.advance(cursor.id, nsu.toString(), r.cStat, ate);
        out.pausadaAte = ate.toISOString();
        out.erro = out.iterations === 1;
        out.mensagem = `SEFAZ indicou consumo indevido (656). Nova consulta liberada às ${hora(ate)}.`;
        break;
      }

      if (r.cStat === '137') {
        // Nada novo: a SEFAZ ainda devolve o ultNSU, que vira o cursor.
        nsu = maior(nsu, toBigInt(r.ultNSU));
        out.finalCursor = nsu.toString();
        const ate = pausar();
        await this.cursorRepository.advance(cursor.id, nsu.toString(), r.cStat, ate);
        out.pausadaAte = ate.toISOString();
        if (out.iterations === 1) {
          out.mensagem = `Nenhuma NF-e nova na SEFAZ. Próxima consulta liberada às ${hora(ate)}.`;
        }
        break;
      }

      if (r.cStat !== '138') {
        await this.cursorRepository.advance(cursor.id, nsu.toString(), r.cStat);
        out.erro = true;
        out.mensagem =
          r.cStat === '593'
            ? 'SEFAZ (593): o certificado não pertence a esta empresa (CNPJ base diferente).'
            : `SEFAZ ${r.cStat ?? '?'}: ${r.xMotivo ?? 'sem motivo informado'}`;
        break;
      }

      for (const doc of r.documentos) {
        try {
          if ((await this.gravarDocZipNfe(company.id, cnpjEmpresa, doc)) === 'gravado') {
            out.capturedDocs += 1;
          }
        } catch (err) {
          logger.warn(
            { err, nsu: doc.nsu, schema: doc.schema },
            'Falha ao gravar docZip — pulando',
          );
        }
      }

      const ult = toBigInt(r.ultNSU);
      const max = r.maxNSU ? toBigInt(r.maxNSU) : ult;
      const avancou = ult > nsu;
      nsu = maior(nsu, ult);
      out.finalCursor = nsu.toString();
      const fimDaFila = nsu >= max;
      const ate = fimDaFila ? pausar() : null;
      await this.cursorRepository.advance(cursor.id, nsu.toString(), r.cStat, ate);
      if (ate) out.pausadaAte = ate.toISOString();
      if (fimDaFila || !avancou) break;
    }
  }

  /**
   * resNFe → resumo (aguarda ciência para virar XML completo); procNFe → XML completo.
   * Eventos e NF-e emitidas pela própria empresa ficam de fora.
   */
  private async gravarDocZipNfe(
    companyId: string,
    cnpjEmpresa: string,
    doc: { nsu: string; schema: string; xml: string },
  ): Promise<Gravacao> {
    if (doc.schema === 'resNFe' || /<(\w+:)?resNFe[\s>]/.test(doc.xml)) {
      const resumo = parseResumoNFe(doc.xml);
      await this.documentRepository.upsertByChave({
        companyId,
        tipo: TipoDFe.NFE_55,
        chaveAcesso: resumo.chaveAcesso,
        numero: resumo.numero,
        serie: resumo.serie,
        emitenteCnpj: resumo.emitenteCnpj,
        emitenteNome: resumo.emitenteNome,
        emitenteUf: resumo.ufEmitente ?? null,
        dhEmissao: resumo.dhEmissao,
        valorTotal: resumo.valorTotal,
        nsu: doc.nsu,
        resumoXml: doc.xml,
      });
      return 'gravado';
    }

    if (doc.schema === 'procNFe' || /<(\w+:)?nfeProc[\s>]/.test(doc.xml)) {
      const nfe = parseReceivedXml(doc.xml);
      if (nfe.emitenteCnpj === cnpjEmpresa) return 'ignorado'; // emitida pela própria empresa
      await this.documentRepository.upsertByChave({
        companyId,
        tipo: nfe.tipo,
        chaveAcesso: nfe.chaveAcesso,
        numero: nfe.numero,
        serie: nfe.serie,
        emitenteCnpj: nfe.emitenteCnpj,
        emitenteNome: nfe.emitenteNome,
        emitenteUf: nfe.emitenteUf,
        dhEmissao: nfe.dhEmissao,
        valorTotal: nfe.valorTotal,
        nsu: doc.nsu,
        xmlCompleto: doc.xml,
      });
      return 'gravado';
    }

    logger.info(
      { schema: doc.schema, nsu: doc.nsu },
      'docZip sem efeito na recepção (evento) — ignorado',
    );
    return 'ignorado';
  }

  // ------------------------------------------------------------ NFS-e (ADN)

  private async sincronizarNfse(company: Company, request: IRequest): Promise<FonteResultado> {
    const out = vazio('nfse');
    const cursor = await this.prepararCursor(company.id, ORIGEM_NSU_NFSE, request.resetCursor);
    const cnpjEmpresa = soDigitos(company.cnpj);
    let nsu = toBigInt(cursor.cursorValue);
    let ignoradas = 0;

    const paginas = this.adnService.paginas({
      companyId: company.id,
      ambiente: company.ambienteSefaz,
      cnpj: cnpjEmpresa,
      // O cursor guarda o último NSU gravado; a consulta começa no seguinte.
      aPartirDoNsu: nsu > 0n ? nsu + 1n : 0n,
      certificateVaultRef: request.certificateVaultRef,
      maxPaginas: request.maxIterations ?? 10,
    });

    try {
      for await (const pagina of paginas) {
        out.iterations += 1;
        for (const doc of pagina.documentos) {
          try {
            if ((await this.gravarNfse(company.id, cnpjEmpresa, doc)) === 'gravado') {
              out.capturedDocs += 1;
            } else {
              ignoradas += 1;
            }
          } catch (err) {
            logger.warn({ err, nsu: doc.nsu }, 'Falha ao gravar NFS-e do ADN — pulando');
          }
        }
        nsu = maior(nsu, toBigInt(pagina.ultimoNsu));
        await this.cursorRepository.advance(cursor.id, nsu.toString(), null);
      }
    } catch (err) {
      out.finalCursor = nsu.toString();
      falhaParcial(out, err, 'NFS-e');
      return out;
    }
    if (out.iterations === 0) {
      await this.cursorRepository.advance(cursor.id, nsu.toString(), null);
    }

    out.finalCursor = nsu.toString();
    out.mensagem =
      out.iterations === 0
        ? 'Nenhuma NFS-e nova no Portal Nacional.'
        : `${out.capturedDocs} NFS-e tomada(s) baixada(s) do Portal Nacional` +
          (ignoradas ? ` (${ignoradas} emitida(s) pela empresa ou evento(s) ignorados).` : '.');
    return out;
  }

  /** Só a NFS-e em que a empresa é tomadora entra na caixa de entrada. */
  private async gravarNfse(
    companyId: string,
    cnpjEmpresa: string,
    doc: { nsu: string; chaveAcesso: string | null; xml: string },
  ): Promise<Gravacao> {
    if (!doc.xml || !ehNfseNacional(doc.xml)) return 'ignorado'; // evento
    const nota = parseNfseNacional(doc.xml, doc.chaveAcesso);
    if (nota.tomadorDocumento !== cnpjEmpresa) return 'ignorado';
    await this.documentRepository.upsertByChave({
      companyId,
      tipo: TipoDFe.NFSE_NACIONAL,
      chaveAcesso: nota.chaveAcesso,
      numero: nota.numero,
      serie: nota.serie,
      emitenteCnpj: nota.prestadorDocumento,
      emitenteNome: nota.prestadorNome,
      emitenteUf: nota.prestadorUf,
      dhEmissao: nota.dhEmissao,
      valorTotal: nota.valorServico,
      nsu: doc.nsu,
      xmlCompleto: doc.xml,
      origemCaptura: OrigemCaptura.ADN_NFSE,
    });
    return 'gravado';
  }

  // ---------------------------------------------------------------- apoio

  private async prepararCursor(
    companyId: string,
    origem: string,
    reset: boolean | undefined,
  ): Promise<NsuCursor> {
    const cursor = await this.cursorRepository.findOrCreate(companyId, origem);
    if (reset) {
      // Zera só o NSU: a pausa da SEFAZ continua valendo (consultar antes dá 656).
      await this.cursorRepository.reset(cursor.id, null);
      cursor.cursorValue = '0';
    }
    return cursor;
  }
}

function vazio(fonte: FonteRecepcao): FonteResultado {
  return {
    fonte,
    consultada: true,
    erro: false,
    iterations: 0,
    capturedDocs: 0,
    finalCursor: '0',
    lastCStat: null,
    xMotivo: null,
    mensagem: '',
    pausadaAte: null,
  };
}

/** Falha no meio da fila: o que já foi gravado fica, e a mensagem diz quanto. */
function falhaParcial(out: FonteResultado, err: unknown, rotulo: string): void {
  out.erro = true;
  const motivo = err instanceof Error ? err.message : 'falha desconhecida';
  out.mensagem =
    out.capturedDocs > 0
      ? `${motivo} (${out.capturedDocs} ${rotulo} já baixada(s) foram mantidas).`
      : motivo;
}

function toBigInt(value: string | null | undefined): bigint {
  const digits = String(value ?? '').replace(/\D/g, '');
  return digits ? BigInt(digits) : 0n;
}

function maior(a: bigint, b: bigint): bigint {
  return a > b ? a : b;
}

function soDigitos(value: string): string {
  return value.replace(/\D/g, '');
}

function hora(date: Date): string {
  return date.toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'America/Sao_Paulo',
  });
}
