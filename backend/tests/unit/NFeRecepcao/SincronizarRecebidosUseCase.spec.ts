import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AuditService } from '@modules/Auditoria/AuditService';
import { IAuditLogRepository } from '@modules/Auditoria/repositories/IAuditLogRepository';
import {
  AmbienteSefaz,
  CodigoRegimeTributario,
  Company,
} from '@modules/Companies/infra/typeorm/entities/Company';
import { ICompanyRepository } from '@modules/Companies/repositories/ICompanyRepository';
import { OrigemCaptura, TipoDFe } from '@modules/NFeRecepcao/domain/nfe-recepcao-enums';
import {
  AdnDistribuicaoService,
  AdnPagina,
} from '@modules/NFeRecepcao/infra/adn/AdnDistribuicaoService';
import { NFeDistribuicaoDFeService } from '@modules/NFeRecepcao/infra/sefaz/NFeDistribuicaoDFeService';
import { NsuCursor } from '@modules/NFeRecepcao/infra/typeorm/entities/NsuCursor';
import { ReceivedDocument } from '@modules/NFeRecepcao/infra/typeorm/entities/ReceivedDocument';
import { INsuCursorRepository } from '@modules/NFeRecepcao/repositories/INsuCursorRepository';
import { IReceivedDocumentRepository } from '@modules/NFeRecepcao/repositories/IReceivedDocumentRepository';
import { SincronizarRecebidosUseCase } from '@modules/NFeRecepcao/useCases/SincronizarRecebidos/SincronizarRecebidosUseCase';
import { NotificationService } from '@modules/Notifications/NotificationService';
import { INotificationRepository } from '@modules/Notifications/repositories/INotificationRepository';

import { makeNfseNacionalXml } from './nfseNacionalFixture';

const CNPJ_EMPRESA = '11222333000181';
const AGORA = new Date('2026-12-02T15:00:00Z');

function makeCompany(): Company {
  return {
    id: 'company-1',
    cnpj: CNPJ_EMPRESA,
    uf: 'SP',
    ambienteSefaz: AmbienteSefaz.HOMOLOGACAO,
    crt: CodigoRegimeTributario.REGIME_NORMAL,
  } as unknown as Company;
}

function makeCursor(origem: string, value = '0', extra: Partial<NsuCursor> = {}): NsuCursor {
  return {
    id: `cursor-${origem}`,
    companyId: 'company-1',
    origem,
    cursorValue: value,
    lastFetchedAt: null,
    lastCStat: null,
    pausedUntil: null,
    ...extra,
  } as unknown as NsuCursor;
}

function resumoXml(chave: string, valor: string): string {
  return [
    '<resNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.01">',
    `<chNFe>${chave}</chNFe>`,
    '<CNPJ>99888777000166</CNPJ>',
    '<xNome>FORNECEDOR EXEMPLO</xNome>',
    '<dhEmi>2026-05-20T10:00:00-03:00</dhEmi>',
    `<vNF>${valor}</vNF>`,
    '</resNFe>',
  ].join('');
}

function procNFeXml(chave: string, emitCnpj: string): string {
  return [
    '<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><NFe>',
    `<infNFe Id="NFe${chave}" versao="4.00">`,
    '<ide><serie>1</serie><nNF>77</nNF><dhEmi>2026-05-21T10:00:00-03:00</dhEmi></ide>',
    `<emit><CNPJ>${emitCnpj}</CNPJ><xNome>FORNECEDOR COMPLETO</xNome><enderEmit><UF>MG</UF></enderEmit></emit>`,
    `<dest><CNPJ>${CNPJ_EMPRESA}</CNPJ></dest>`,
    '<total><ICMSTot><vNF>250.00</vNF></ICMSTot></total>',
    '</infNFe></NFe></nfeProc>',
  ].join('');
}

const CHAVE_1 = '35260599888777000166550010000000011000000017';
const CHAVE_2 = '35260599888777000166550010000000021000000020';

describe('SincronizarRecebidosUseCase', () => {
  let cursors: Record<string, NsuCursor>;
  let cursorRepo: INsuCursorRepository;
  let documentRepo: IReceivedDocumentRepository;
  let distribService: NFeDistribuicaoDFeService;
  let adnPaginas: AdnPagina[];
  let adnErro: Error | null;
  let adnService: AdnDistribuicaoService;
  let useCase: SincronizarRecebidosUseCase;
  const consultar = () => distribService.consultarPorNSU as ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(AGORA);

    cursors = {
      sefaz_nfe_cte: makeCursor('sefaz_nfe_cte', '100'),
      adn_nfse: makeCursor('adn_nfse', '0'),
    };
    cursorRepo = {
      findOrCreate: vi.fn(async (_c: string, origem: string) => cursors[origem]),
      advance: vi.fn(async () => undefined),
      reset: vi.fn(async () => undefined),
    };
    documentRepo = {
      upsertByChave: vi.fn(async () => ({ id: 'doc-1' }) as ReceivedDocument),
      findById: vi.fn(),
      findByChave: vi.fn(),
      list: vi.fn(),
      setXmlCompleto: vi.fn(),
      update: vi.fn(),
    };
    distribService = { consultarPorNSU: vi.fn() } as unknown as NFeDistribuicaoDFeService;

    adnPaginas = [];
    adnErro = null;
    adnService = {
      paginas: vi.fn(async function* () {
        for (const p of adnPaginas) yield p;
        if (adnErro) throw adnErro;
      }),
    } as unknown as AdnDistribuicaoService;

    const companyRepo = { findById: vi.fn(async () => makeCompany()) } as unknown as ICompanyRepository;
    const audit = new AuditService({ create: vi.fn(), list: vi.fn() } as unknown as IAuditLogRepository);
    const notifications = new NotificationService({
      create: vi.fn(async () => ({ id: 'n-1' }) as never),
      list: vi.fn(),
      markRead: vi.fn(),
      countUnread: vi.fn(),
    } as unknown as INotificationRepository);

    useCase = new SincronizarRecebidosUseCase(
      companyRepo,
      cursorRepo,
      documentRepo,
      distribService,
      adnService,
      audit,
      notifications,
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('NF-e (Distribuição DF-e)', () => {
    const run = (extra: Record<string, unknown> = {}) =>
      useCase.execute({
        companyId: 'company-1',
        certificateVaultRef: 'cert-1',
        fontes: ['nfe'],
        ...extra,
      });

    it('avança o cursor pelo ultNSU (não pelo maxNSU) e continua até o fim da fila', async () => {
      consultar()
        .mockResolvedValueOnce({
          cStat: '138',
          xMotivo: 'Documento(s) localizado(s)',
          ultNSU: '000000000000150',
          maxNSU: '000000000000300',
          documentos: [{ nsu: '150', schema: 'resNFe', xml: resumoXml(CHAVE_1, '1000.00') }],
        })
        .mockResolvedValueOnce({
          cStat: '138',
          xMotivo: 'Documento(s) localizado(s)',
          ultNSU: '000000000000300',
          maxNSU: '000000000000300',
          documentos: [{ nsu: '300', schema: 'resNFe', xml: resumoXml(CHAVE_2, '50.00') }],
        });

      const out = await run();

      // 2ª consulta parte do ultNSU da 1ª (150) — com o maxNSU pularia 151..300.
      expect(consultar().mock.calls.map((c) => c[0].ultNSU)).toEqual(['100', '150']);
      expect(out.capturedDocs).toBe(2);
      expect(out.finalCursor).toBe('300');
      expect(documentRepo.upsertByChave).toHaveBeenCalledWith(
        expect.objectContaining({ chaveAcesso: CHAVE_1, valorTotal: '1000.00', nsu: '150' }),
      );
      // Fim da fila (ultNSU = maxNSU): pausa de 1 h gravada no cursor.
      const pausa = new Date(AGORA.getTime() + 3_600_000);
      expect(cursorRepo.advance).toHaveBeenLastCalledWith('cursor-sefaz_nfe_cte', '300', '138', pausa);
      expect(out.fontes[0].pausadaAte).toBe(pausa.toISOString());
    });

    it('grava o XML completo (procNFe) e ignora NF-e emitida pela própria empresa', async () => {
      const chavePropria = '35260511222333000181550010000000991000000015';
      consultar().mockResolvedValueOnce({
        cStat: '138',
        xMotivo: 'ok',
        ultNSU: '102',
        maxNSU: '102',
        documentos: [
          { nsu: '101', schema: 'procNFe', xml: procNFeXml(CHAVE_1, '99888777000166') },
          { nsu: '102', schema: 'procNFe', xml: procNFeXml(chavePropria, CNPJ_EMPRESA) },
        ],
      });

      const out = await run();

      expect(out.capturedDocs).toBe(1);
      expect(documentRepo.upsertByChave).toHaveBeenCalledTimes(1);
      expect(documentRepo.upsertByChave).toHaveBeenCalledWith(
        expect.objectContaining({
          tipo: TipoDFe.NFE_55,
          chaveAcesso: CHAVE_1,
          emitenteNome: 'FORNECEDOR COMPLETO',
          valorTotal: '250.00',
          xmlCompleto: expect.stringContaining('<nfeProc'),
        }),
      );
    });

    it('cStat 137 grava o ultNSU, pausa 1 h e não consulta de novo', async () => {
      consultar().mockResolvedValue({
        cStat: '137',
        xMotivo: 'Nenhum documento localizado',
        ultNSU: '000000000000120',
        maxNSU: '000000000000120',
        documentos: [],
      });

      const out = await run();

      expect(consultar()).toHaveBeenCalledTimes(1);
      expect(cursorRepo.advance).toHaveBeenCalledWith(
        'cursor-sefaz_nfe_cte',
        '120',
        '137',
        new Date(AGORA.getTime() + 3_600_000),
      );
      expect(out.fontes[0].mensagem).toMatch(/Nenhuma NF-e nova/);
      expect(out.fontes[0].erro).toBe(false);
    });

    it('com a fonte em pausa não chama a SEFAZ (evita o 656)', async () => {
      cursors.sefaz_nfe_cte = makeCursor('sefaz_nfe_cte', '120', {
        lastCStat: '137',
        pausedUntil: new Date(AGORA.getTime() + 20 * 60_000),
      });

      const out = await run();

      expect(consultar()).not.toHaveBeenCalled();
      expect(out.fontes[0].consultada).toBe(false);
      expect(out.fontes[0].mensagem).toMatch(/só aceita nova consulta às/);
    });

    it('656 pausa e informa o consumo indevido', async () => {
      consultar().mockResolvedValue({
        cStat: '656',
        xMotivo: 'Rejeicao: Consumo Indevido',
        ultNSU: null,
        maxNSU: null,
        documentos: [],
      });

      const out = await run();

      expect(cursorRepo.advance).toHaveBeenCalledWith(
        'cursor-sefaz_nfe_cte',
        '100',
        '656',
        expect.any(Date),
      );
      expect(out.fontes[0].mensagem).toMatch(/consumo indevido/i);
    });

    it('rejeição (593) vira mensagem de erro sem pausa', async () => {
      consultar().mockResolvedValue({
        cStat: '593',
        xMotivo: 'CNPJ-Base consultado difere do CNPJ-Base do Certificado Digital',
        ultNSU: null,
        maxNSU: null,
        documentos: [],
      });

      const out = await run();

      expect(out.fontes[0].erro).toBe(true);
      expect(out.fontes[0].mensagem).toMatch(/certificado não pertence/);
      expect(cursorRepo.advance).toHaveBeenCalledWith('cursor-sefaz_nfe_cte', '100', '593');
    });

    it('falha individual de gravação não interrompe o lote', async () => {
      (documentRepo.upsertByChave as ReturnType<typeof vi.fn>)
        .mockRejectedValueOnce(new Error('boom'))
        .mockResolvedValue({ id: 'doc-2' } as ReceivedDocument);
      consultar().mockResolvedValueOnce({
        cStat: '138',
        xMotivo: 'ok',
        ultNSU: '101',
        maxNSU: '101',
        documentos: [
          { nsu: '100', schema: 'resNFe', xml: resumoXml(CHAVE_1, '50') },
          { nsu: '101', schema: 'resNFe', xml: resumoXml(CHAVE_2, '100') },
        ],
      });

      const out = await run();
      expect(out.capturedDocs).toBe(1);
    });

    it('respeita maxIterations quando a SEFAZ ainda tem documentos', async () => {
      let ult = 100;
      consultar().mockImplementation(async () => {
        ult += 50;
        return {
          cStat: '138',
          xMotivo: 'ok',
          ultNSU: String(ult),
          maxNSU: '99999',
          documentos: [{ nsu: String(ult), schema: 'resNFe', xml: resumoXml(CHAVE_1, '1.00') }],
        };
      });

      const out = await run({ maxIterations: 2 });
      expect(out.fontes[0].iterations).toBe(2);
      expect(out.finalCursor).toBe('200');
      expect(out.fontes[0].pausadaAte).toBeNull();
    });

    it('erro de comunicação vira mensagem da fonte, sem derrubar a sincronização', async () => {
      consultar().mockRejectedValue(new Error('Falha ao comunicar com SEFAZ NACIONAL: timeout'));

      const out = await run();
      expect(out.fontes[0].erro).toBe(true);
      expect(out.fontes[0].mensagem).toMatch(/timeout/);
    });

    it('reset zera o NSU antes de consultar', async () => {
      consultar().mockResolvedValue({
        cStat: '137',
        xMotivo: 'Nenhum documento',
        ultNSU: '0',
        maxNSU: '0',
        documentos: [],
      });

      await run({ resetCursor: true });
      expect(cursorRepo.reset).toHaveBeenCalledWith('cursor-sefaz_nfe_cte', null);
      expect(consultar().mock.calls[0][0].ultNSU).toBe('0');
    });
  });

  describe('NFS-e (ADN — Portal Nacional)', () => {
    const run = () =>
      useCase.execute({ companyId: 'company-1', certificateVaultRef: 'cert-1', fontes: ['nfse'] });

    it('grava a NFS-e em que a empresa é tomadora e ignora a emitida por ela e eventos', async () => {
      const tomada = makeNfseNacionalXml({ prestador: '99888777000166', tomador: CNPJ_EMPRESA });
      const prestada = makeNfseNacionalXml({
        prestador: CNPJ_EMPRESA,
        tomador: '55444333000122',
        numero: '9',
      });
      adnPaginas = [
        {
          ultimoNsu: '12',
          documentos: [
            { nsu: '10', chaveAcesso: null, tipoDocumento: 'NFSE', xml: tomada },
            { nsu: '11', chaveAcesso: null, tipoDocumento: 'NFSE', xml: prestada },
            { nsu: '12', chaveAcesso: null, tipoDocumento: 'EVENTO', xml: '<evento/>' },
          ],
        },
      ];

      const out = await run();

      expect(out.capturedDocs).toBe(1);
      expect(documentRepo.upsertByChave).toHaveBeenCalledTimes(1);
      expect(documentRepo.upsertByChave).toHaveBeenCalledWith(
        expect.objectContaining({
          tipo: TipoDFe.NFSE_NACIONAL,
          origemCaptura: OrigemCaptura.ADN_NFSE,
          emitenteCnpj: '99888777000166',
          emitenteNome: 'PRESTADOR DE SERVICOS LTDA',
          valorTotal: '1500.00',
          nsu: '10',
        }),
      );
      expect(cursorRepo.advance).toHaveBeenCalledWith('cursor-adn_nfse', '12', null);
      expect(out.fontes[0].mensagem).toMatch(/1 NFS-e tomada/);
    });

    it('começa no NSU seguinte ao último gravado', async () => {
      cursors.adn_nfse = makeCursor('adn_nfse', '41');
      await run();
      expect((adnService.paginas as ReturnType<typeof vi.fn>).mock.calls[0][0].aPartirDoNsu).toBe(42n);
    });

    it('falha no meio mantém o que já foi gravado e informa', async () => {
      adnPaginas = [
        {
          ultimoNsu: '5',
          documentos: [
            {
              nsu: '5',
              chaveAcesso: null,
              tipoDocumento: 'NFSE',
              xml: makeNfseNacionalXml({ prestador: '99888777000166', tomador: CNPJ_EMPRESA }),
            },
          ],
        },
      ];
      adnErro = new Error('Portal Nacional respondeu HTTP 503.');

      const out = await run();

      expect(out.fontes[0].erro).toBe(true);
      expect(out.fontes[0].mensagem).toMatch(/503.*1 NFS-e já baixada/);
      expect(cursorRepo.advance).toHaveBeenCalledWith('cursor-adn_nfse', '5', null);
    });
  });

  it('roda as duas fontes por padrão e uma falha não impede a outra', async () => {
    consultar().mockRejectedValue(new Error('SEFAZ fora'));
    adnPaginas = [
      {
        ultimoNsu: '1',
        documentos: [
          {
            nsu: '1',
            chaveAcesso: null,
            tipoDocumento: 'NFSE',
            xml: makeNfseNacionalXml({ prestador: '99888777000166', tomador: CNPJ_EMPRESA }),
          },
        ],
      },
    ];

    const out = await useCase.execute({ companyId: 'company-1', certificateVaultRef: 'cert-1' });

    expect(out.fontes.map((f) => [f.fonte, f.erro])).toEqual([
      ['nfe', true],
      ['nfse', false],
    ]);
    expect(out.capturedDocs).toBe(1);
  });

  it('empresa sem CNPJ falha com BusinessRuleError', async () => {
    const companyRepo = {
      findById: vi.fn(async () => ({ ...makeCompany(), cnpj: '' })),
    } as unknown as ICompanyRepository;
    const semCnpj = new SincronizarRecebidosUseCase(
      companyRepo,
      cursorRepo,
      documentRepo,
      distribService,
      adnService,
      new AuditService({ create: vi.fn(), list: vi.fn() } as unknown as IAuditLogRepository),
      new NotificationService({ create: vi.fn() } as unknown as INotificationRepository),
    );
    await expect(
      semCnpj.execute({ companyId: 'company-1', certificateVaultRef: 'cert-1' }),
    ).rejects.toThrow(/CNPJ/i);
  });
});
