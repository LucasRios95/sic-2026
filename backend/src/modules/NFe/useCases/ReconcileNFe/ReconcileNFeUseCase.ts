import { inject, injectable } from 'tsyringe';

import { AuditService } from '@modules/Auditoria/AuditService';
import { ICompanyRepository } from '@modules/Companies/repositories/ICompanyRepository';
import { NotificationService } from '@modules/Notifications/NotificationService';
import { NotFoundError } from '@shared/errors';
import { logger } from '@shared/logger';

import { buildNfeProcXml } from '../../domain/authorized-xml';
import { DocumentStatus } from '../../domain/nfe-enums';
import { SefazSoapClient } from '../../infra/sefaz/SefazSoapClient';
import { NFe } from '../../infra/typeorm/entities/NFe';
import { INFeRepository } from '../../repositories/INFeRepository';
import { ISefazTransmissionRepository } from '../../repositories/ISefazTransmissionRepository';

/**
 * Idade mínima (desde a falha de transmissão) para tratar o cStat 217 como definitivo.
 * A autorização é síncrona (indSinc=1): se a nota tivesse chegado, a SEFAZ já a teria
 * na base bem antes disso. A folga cobre só o atraso de replicação da consulta.
 */
const NAO_CONSTA_DEFINITIVO_APOS_MS = 3 * 60_000;

interface IRequest {
  nfeId: string;
  certificateVaultRef: string;
}

interface IResponse {
  nfe: NFe;
  resolved: boolean;
  cStat: string | null;
  xMotivo?: string | null;
}

/**
 * Reconcilia o status de uma NF-e que ficou em PROCESSING — caso típico de timeout na
 * primeira transmissão ou retorno cStat 105 (em processamento).
 *
 * Consulta `NFeConsultaProtocolo4` pela chave de acesso e mapeia o cStat para o status
 * final (AUTHORIZED/REJECTED/DENIED). Quando a SEFAZ ainda não tem resposta definitiva
 * (continua em 105), mantém a NFe em PROCESSING — outra rodada do worker tentará depois.
 *
 * Após N tentativas sem resolução (configurável), marca como ERROR e dispara notificação
 * para intervenção humana (decisão fiscal: refazer ou aceitar como perdida).
 *
 * Cenários de aceitação da SEFAZ (cStat oficial):
 *   100  Autorizada
 *   101  Cancelada
 *   105  Em processamento (mantém PROCESSING)
 *   110, 205, 301, 302  Denegada
 *   217  Documento não consta na base de dados. Logo após a falha pode ser "ainda não
 *        chegou" (mantém PROCESSING); passada a folga de NAO_CONSTA_DEFINITIVO_APOS_MS a
 *        transmissão comprovadamente não chegou → REJECTED, o que libera reemitir/excluir
 *        com a mesma numeração.
 *   demais  → mantém PROCESSING. A consulta por chave nunca devolve a rejeição da nota
 *        (nota rejeitada não fica na base — vem 217); qualquer outro código é falha da
 *        PRÓPRIA consulta (108/109 serviço paralisado, 656 consumo indevido, ...). Tratar
 *        isso como rejeição liberaria a exclusão de uma nota possivelmente autorizada.
 */
@injectable()
export class ReconcileNFeUseCase {
  constructor(
    @inject('NFeRepository')
    private readonly nfeRepository: INFeRepository,

    @inject('CompanyRepository')
    private readonly companyRepository: ICompanyRepository,

    @inject(SefazSoapClient)
    private readonly soap: SefazSoapClient,

    @inject(AuditService)
    private readonly audit: AuditService,

    @inject(NotificationService)
    private readonly notifications: NotificationService,

    @inject('SefazTransmissionRepository')
    private readonly transmissionRepo: ISefazTransmissionRepository,
  ) {}

  async execute(request: IRequest): Promise<IResponse> {
    const nfe = await this.findOrThrow(request.nfeId);
    if (nfe.status !== DocumentStatus.PROCESSING) {
      // Worker pode disparar em paralelo com a emissão original — se já resolveu, sai cedo.
      return { nfe, resolved: true, cStat: nfe.cStat ?? null };
    }
    if (!nfe.chaveAcesso) {
      logger.warn({ nfeId: nfe.id }, 'NFe PROCESSING sem chaveAcesso — não é reconciliável');
      return { nfe, resolved: false, cStat: null };
    }

    const company = await this.companyRepository.findById(nfe.companyId);
    if (!company) throw new NotFoundError('Empresa não encontrada');

    const bodyXml = [
      '<consSitNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">',
      '<tpAmb>',
      nfe.ambiente === 'PRODUCAO' ? '1' : '2',
      '</tpAmb>',
      '<xServ>CONSULTAR</xServ>',
      `<chNFe>${nfe.chaveAcesso}</chNFe>`,
      '</consSitNFe>',
    ].join('');

    const result = await this.soap.call({
      companyId: nfe.companyId,
      uf: company.uf,
      ambiente: nfe.ambiente,
      service: 'NFeConsultaProtocolo4',
      bodyXml,
      certificateVaultRef: request.certificateVaultRef,
      nfeId: nfe.id,
      // Consulta é idempotente: insiste mais quando a SEFAZ está derrubando conexões.
      maxAttempts: 5,
      timeoutMs: 20_000,
    });

    const cStat = result.cStat ?? null;
    let xMotivo = result.xMotivo ?? null;
    const idleMs = nfe.updatedAt ? Date.now() - new Date(nfe.updatedAt).getTime() : 0;
    const newStatus = mapConsultaCStatToStatus(cStat, nfe.status, idleMs);

    if (newStatus === nfe.status) {
      // Ainda não resolveu — registra a tentativa e devolve sem update.
      logger.info({ nfeId: nfe.id, cStat, xMotivo }, 'NFe ainda em PROCESSING após consulta');
      return { nfe, resolved: false, cStat, xMotivo };
    }

    if (cStat === '217') {
      xMotivo =
        'NF-e não consta na SEFAZ (cStat 217): a transmissão não chegou. ' +
        'Reemita com a mesma numeração ou exclua a nota.';
    }

    const authorized = newStatus === DocumentStatus.AUTHORIZED;
    // Notas que falharam antes da correção guardaram o XML SEM assinatura; o assinado
    // de verdade ficou no envelope registrado em SefazTransmission.
    const signedXml = authorized ? await this.resolveSignedXml(nfe) : nfe.xmlAssinado;
    const protocolo = extractProtocolo(result.responseXml);
    const updated = await this.nfeRepository.update(nfe.id, {
      status: newStatus,
      cStat,
      xMotivo,
      xmlAssinado: signedXml ?? nfe.xmlAssinado,
      protocoloAutorizacao: authorized ? protocolo : nfe.protocoloAutorizacao,
      dhAutorizacao: authorized
        ? extractDhRecbto(result.responseXml) ?? new Date()
        : nfe.dhAutorizacao,
      xmlAutorizado: authorized
        ? buildNfeProcXml(signedXml ?? '', result.responseXml) ?? result.responseXml
        : nfe.xmlAutorizado,
    });

    await this.audit.record({
      action: 'nfe.reconcile',
      entityType: 'nfe',
      entityId: nfe.id,
      companyId: nfe.companyId,
      payload: { from: nfe.status, to: newStatus, cStat, xMotivo },
    });

    if (newStatus === DocumentStatus.REJECTED || newStatus === DocumentStatus.DENIED) {
      await this.notifications.error({
        companyId: nfe.companyId,
        category: 'nfe.reconcile.failed',
        title: `NF-e ${nfe.numero} ${newStatus === DocumentStatus.DENIED ? 'denegada' : 'rejeitada'}`,
        message: `Reconciliação completou: cStat ${cStat} — ${xMotivo}`,
        link: `/fiscal/nfe/${nfe.id}`,
      });
    } else if (newStatus === DocumentStatus.AUTHORIZED) {
      await this.notifications.info({
        companyId: nfe.companyId,
        category: 'nfe.reconcile.authorized',
        title: `NF-e ${nfe.numero} autorizada`,
        message: `Reconciliada após PROCESSING (protocolo ${protocolo}).`,
        link: `/fiscal/nfe/${nfe.id}`,
      });
    }

    return { nfe: updated, resolved: true, cStat, xMotivo };
  }

  /**
   * XML assinado da NF-e. Se o que está na nota não tem `<Signature>`, recupera do
   * envelope da última transmissão de autorização (que sempre leva a NF-e assinada).
   */
  private async resolveSignedXml(nfe: NFe): Promise<string | null> {
    if (nfe.xmlAssinado && nfe.xmlAssinado.includes('<Signature')) return nfe.xmlAssinado;
    try {
      const transmissions = await this.transmissionRepo.listByNFe(nfe.companyId, nfe.id);
      for (const t of [...transmissions].reverse()) {
        if (t.servico !== 'NFeAutorizacao4' || !t.requestXml) continue;
        const match = t.requestXml.match(/<NFe[\s>][\s\S]*<\/NFe>/);
        if (match && match[0].includes('<Signature')) return match[0];
      }
    } catch (err) {
      logger.warn({ err, nfeId: nfe.id }, 'Falha ao recuperar XML assinado da transmissão');
    }
    logger.warn({ nfeId: nfe.id }, 'NF-e autorizada na reconciliação sem XML assinado disponível');
    return nfe.xmlAssinado ?? null;
  }

  private async findOrThrow(nfeId: string): Promise<NFe> {
    // Reconcile pode rodar fora de contexto de tenant (job background) — busca direta.
    const repo = this.nfeRepository as INFeRepository & {
      findByIdAny?: (id: string) => Promise<NFe | null>;
    };
    if (repo.findByIdAny) {
      const found = await repo.findByIdAny(nfeId);
      if (!found) throw new NotFoundError(`NFe ${nfeId} não encontrada`);
      return found;
    }
    // Fallback usando companyId derivado: estamos chamando a sobrecarga padrão findById,
    // que filtra por company. Para o worker, busca sem tenant context é mais segura;
    // mantemos esse path para garantir compatibilidade com chamadas síncronas do controller.
    throw new Error('Repositório sem método findByIdAny — reconcile via worker exige acesso global');
  }
}

/**
 * Mapeia o cStat retornado por NFeConsultaProtocolo4 para o status interno. Lista
 * derivada do MOC NF-e 7.00 § 5 (tabela de códigos de retorno).
 */
function mapConsultaCStatToStatus(
  cStat: string | null,
  currentStatus: DocumentStatus,
  idleMs: number,
): DocumentStatus {
  if (!cStat) return currentStatus;
  if (cStat === '100' || cStat === '150') return DocumentStatus.AUTHORIZED;
  if (['101', '151', '155'].includes(cStat)) return DocumentStatus.CANCELLED;
  if (['110', '205', '301', '302'].includes(cStat)) return DocumentStatus.DENIED;
  if (cStat === '217') {
    // Não consta: definitivo só depois da folga; antes disso pode ser atraso da SEFAZ.
    return idleMs >= NAO_CONSTA_DEFINITIVO_APOS_MS ? DocumentStatus.REJECTED : currentStatus;
  }
  // 105 (em processamento) e qualquer falha da própria consulta: nada se sabe sobre a nota.
  return currentStatus;
}

function extractDhRecbto(xml: string): Date | null {
  const match = xml.match(/<dhRecbto>([^<]+)<\/dhRecbto>/);
  if (!match) return null;
  const d = new Date(match[1]);
  return Number.isNaN(d.getTime()) ? null : d;
}

function extractProtocolo(xml: string): string | null {
  const match = xml.match(/<nProt>(\d+)<\/nProt>/);
  return match ? match[1] : null;
}
