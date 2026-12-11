import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AuditService } from '@modules/Auditoria/AuditService';
import { IAuditLogRepository } from '@modules/Auditoria/repositories/IAuditLogRepository';
import {
  AmbienteSefaz,
  CodigoRegimeTributario,
  Company,
} from '@modules/Companies/infra/typeorm/entities/Company';
import { ICompanyRepository } from '@modules/Companies/repositories/ICompanyRepository';
import { DocumentStatus } from '@modules/NFe/domain/nfe-enums';
import { NFe } from '@modules/NFe/infra/typeorm/entities/NFe';
import { SefazSoapClient } from '@modules/NFe/infra/sefaz/SefazSoapClient';
import { SefazTransmission } from '@modules/NFe/infra/typeorm/entities/SefazTransmission';
import { INFeRepository } from '@modules/NFe/repositories/INFeRepository';
import { ISefazTransmissionRepository } from '@modules/NFe/repositories/ISefazTransmissionRepository';
import { ReconcileNFeUseCase } from '@modules/NFe/useCases/ReconcileNFe/ReconcileNFeUseCase';
import { NotificationService } from '@modules/Notifications/NotificationService';
import { INotificationRepository } from '@modules/Notifications/repositories/INotificationRepository';

function nfeProcessing(): NFe {
  return {
    id: 'nfe-1',
    companyId: 'company-1',
    numero: '42',
    chaveAcesso: '35260611222333000181550010000000011000000017',
    status: DocumentStatus.PROCESSING,
    ambiente: AmbienteSefaz.HOMOLOGACAO,
  } as unknown as NFe;
}

function setup(
  soapResponse: Partial<Awaited<ReturnType<SefazSoapClient['call']>>>,
  initial = nfeProcessing(),
  transmissions: Partial<SefazTransmission>[] = [],
) {
  const nfeRepo: INFeRepository = {
    findByIdempotencyKey: vi.fn(),
    findById: vi.fn(),
    findByIdAny: vi.fn(async () => initial),
    findByIdWithRelations: vi.fn(),
    listStaleProcessing: vi.fn(),
    createAggregate: vi.fn(),
    update: vi.fn(async (_id, p) => ({ ...initial, ...p } as NFe)),
    list: vi.fn(),
  };
  const companyRepo: ICompanyRepository = {
    create: vi.fn(),
    findById: vi.fn(
      async () =>
        ({
          id: 'company-1',
          uf: 'SP',
          ambienteSefaz: AmbienteSefaz.HOMOLOGACAO,
          crt: CodigoRegimeTributario.REGIME_NORMAL,
        }) as Company,
    ),
    findByCnpj: vi.fn(),
    findByIds: vi.fn(),
    listByTenant: vi.fn(),
  };
  const soap = {
    call: vi.fn(async () => ({
      cStat: '105',
      xMotivo: 'Em processamento',
      responseXml: '',
      durationMs: 80,
      httpStatus: 200,
      endpointUrl: 'https://t',
      ...soapResponse,
    })),
  } as unknown as SefazSoapClient;
  const audit = new AuditService({ create: vi.fn(), list: vi.fn() } as unknown as IAuditLogRepository);
  const notifications = new NotificationService({
    create: vi.fn(),
    list: vi.fn(),
    markAsRead: vi.fn(),
    markAllAsRead: vi.fn(),
  } as unknown as INotificationRepository);

  const transmissionRepo = {
    create: vi.fn(),
    listByNFe: vi.fn(async () => transmissions),
  } as unknown as ISefazTransmissionRepository;

  const useCase = new ReconcileNFeUseCase(
    nfeRepo,
    companyRepo,
    soap,
    audit,
    notifications,
    transmissionRepo,
  );
  return { useCase, nfeRepo, soap };
}

describe('ReconcileNFeUseCase', () => {
  beforeEach(() => vi.clearAllMocks());

  it('cStat 100: marca AUTHORIZED + protocolo + dhAutorizacao', async () => {
    const { useCase, nfeRepo } = setup({
      cStat: '100',
      xMotivo: 'Autorizado',
      responseXml: '<retConsSitNFe><nProt>12345</nProt></retConsSitNFe>',
    });
    const result = await useCase.execute({
      nfeId: 'nfe-1',
      certificateVaultRef: 'mem:c1',
    });
    expect(result.resolved).toBe(true);
    expect(result.nfe.status).toBe(DocumentStatus.AUTHORIZED);
    expect(nfeRepo.update).toHaveBeenCalledWith(
      'nfe-1',
      expect.objectContaining({
        status: DocumentStatus.AUTHORIZED,
        protocoloAutorizacao: '12345',
      }),
    );
  });

  it('cStat 105: mantém PROCESSING sem update', async () => {
    const { useCase, nfeRepo } = setup({ cStat: '105', xMotivo: 'Em processamento' });
    const result = await useCase.execute({ nfeId: 'nfe-1', certificateVaultRef: 'm:c' });
    expect(result.resolved).toBe(false);
    expect(nfeRepo.update).not.toHaveBeenCalled();
  });

  it('cStat 217 logo após a falha: mantém PROCESSING para nova tentativa', async () => {
    const recente = { ...nfeProcessing(), updatedAt: new Date() } as NFe;
    const { useCase, nfeRepo } = setup({ cStat: '217', xMotivo: 'Não consta' }, recente);
    const result = await useCase.execute({ nfeId: 'nfe-1', certificateVaultRef: 'm:c' });
    expect(result.resolved).toBe(false);
    expect(nfeRepo.update).not.toHaveBeenCalled();
  });

  it('cStat 217 passada a folga: transmissão não chegou → REJECTED (libera reemitir/excluir)', async () => {
    const antiga = { ...nfeProcessing(), updatedAt: new Date(Date.now() - 10 * 60_000) } as NFe;
    const { useCase } = setup({ cStat: '217', xMotivo: 'Não consta' }, antiga);
    const result = await useCase.execute({ nfeId: 'nfe-1', certificateVaultRef: 'm:c' });
    expect(result.resolved).toBe(true);
    expect(result.nfe.status).toBe(DocumentStatus.REJECTED);
    expect(result.nfe.cStat).toBe('217');
  });

  it('cStat 100 com XML sem assinatura: recupera o assinado do envelope transmitido', async () => {
    const semAssinatura = { ...nfeProcessing(), xmlAssinado: '<NFe><infNFe/></NFe>' } as NFe;
    const assinado = '<NFe xmlns="x"><infNFe/><Signature>s</Signature></NFe>';
    const { useCase, nfeRepo } = setup(
      {
        cStat: '100',
        responseXml: '<retConsSitNFe><protNFe><infProt><nProt>9</nProt></infProt></protNFe></retConsSitNFe>',
      },
      semAssinatura,
      [{ servico: 'NFeAutorizacao4', requestXml: `<enviNFe>${assinado}</enviNFe>` }],
    );
    await useCase.execute({ nfeId: 'nfe-1', certificateVaultRef: 'm:c' });
    expect(nfeRepo.update).toHaveBeenCalledWith(
      'nfe-1',
      expect.objectContaining({
        xmlAssinado: assinado,
        xmlAutorizado: expect.stringContaining('<Signature>s</Signature>'),
      }),
    );
  });

  it('cStat 110 (denegada): marca DENIED', async () => {
    const { useCase } = setup({ cStat: '110', xMotivo: 'Uso denegado' });
    const result = await useCase.execute({ nfeId: 'nfe-1', certificateVaultRef: 'm:c' });
    expect(result.nfe.status).toBe(DocumentStatus.DENIED);
  });

  it('falha da própria consulta (cStat 109 serviço paralisado): NÃO vira rejeição', async () => {
    const antiga = { ...nfeProcessing(), updatedAt: new Date(Date.now() - 10 * 60_000) } as NFe;
    const { useCase, nfeRepo } = setup({ cStat: '109', xMotivo: 'Serviço paralisado' }, antiga);
    const result = await useCase.execute({ nfeId: 'nfe-1', certificateVaultRef: 'm:c' });
    expect(result.resolved).toBe(false);
    expect(nfeRepo.update).not.toHaveBeenCalled();
  });

  it('NFe já saiu de PROCESSING: short-circuit sem chamar SEFAZ', async () => {
    const already = { ...nfeProcessing(), status: DocumentStatus.AUTHORIZED } as NFe;
    const { useCase, soap } = setup({}, already);
    const result = await useCase.execute({ nfeId: 'nfe-1', certificateVaultRef: 'm:c' });
    expect(result.resolved).toBe(true);
    expect(soap.call).not.toHaveBeenCalled();
  });

  it('NFe sem chaveAcesso: não reconcilia (warning + resolved=false)', async () => {
    const noChave = { ...nfeProcessing(), chaveAcesso: null } as NFe;
    const { useCase, soap } = setup({}, noChave);
    const result = await useCase.execute({ nfeId: 'nfe-1', certificateVaultRef: 'm:c' });
    expect(result.resolved).toBe(false);
    expect(soap.call).not.toHaveBeenCalled();
  });
});
