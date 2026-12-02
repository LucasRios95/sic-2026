import https from 'node:https';
import { gzipSync } from 'node:zlib';

import { describe, expect, it, vi } from 'vitest';

import { AmbienteSefaz } from '@modules/Companies/infra/typeorm/entities/Company';
import { NFeSigner } from '@modules/NFe/infra/signing/NFeSigner';
import {
  AdnDistribuicaoService,
  lerLote,
} from '@modules/NFeRecepcao/infra/adn/AdnDistribuicaoService';
import { ehNfseNacional, parseNfseNacional } from '@modules/NFeRecepcao/infra/adn/nfseNacionalParser';
import { CertificateAccessor } from '@shared/container/providers/CertificateVault/CertificateAccessor';

import { makeNfseNacionalXml } from './nfseNacionalFixture';

const gz = (xml: string) => gzipSync(Buffer.from(xml, 'utf8')).toString('base64');

describe('parseNfseNacional', () => {
  it('lê chave de 50 dígitos, prestador, tomador, data e valor do serviço', () => {
    const xml = makeNfseNacionalXml({ prestador: '99888777000166', tomador: '11222333000181' });
    const nota = parseNfseNacional(xml);

    expect(nota.chaveAcesso).toMatch(/^\d{50}$/);
    expect(nota.numero).toBe('123');
    expect(nota.serie).toBe('900');
    expect(nota.prestadorDocumento).toBe('99888777000166');
    expect(nota.prestadorNome).toBe('PRESTADOR DE SERVICOS LTDA');
    expect(nota.prestadorUf).toBe('SP');
    expect(nota.tomadorDocumento).toBe('11222333000181');
    expect(nota.valorServico).toBe('1500.00');
    expect(nota.dhEmissao.toISOString()).toBe('2026-11-10T17:00:00.000Z');
  });

  it('prestador diferente do emitente não herda o nome do emitente', () => {
    const xml = makeNfseNacionalXml({ prestador: '99888777000166', tomador: '11222333000181' })
      .replace('<prest><CNPJ>99888777000166</CNPJ>', '<prest><CNPJ>12345678000195</CNPJ>');
    const nota = parseNfseNacional(xml);
    expect(nota.prestadorDocumento).toBe('12345678000195');
    expect(nota.prestadorNome).toBe('Prestador 12345678000195');
    expect(nota.prestadorUf).toBeNull();
  });

  it('distingue NFS-e de evento', () => {
    expect(ehNfseNacional(makeNfseNacionalXml({ prestador: '1', tomador: '2' }))).toBe(true);
    expect(ehNfseNacional('<evento><infEvento/></evento>')).toBe(false);
  });

  it('XML sem infNFSe é recusado', () => {
    expect(() => parseNfseNacional('<evento/>')).toThrow(/infNFSe/);
  });
});

describe('lerLote (ADN)', () => {
  it('descompacta os documentos do lote', () => {
    const corpo = JSON.stringify({
      StatusProcessamento: 'DOCUMENTOS_LOCALIZADOS',
      LoteDFe: [{ NSU: 7, ChaveAcesso: 'abc', TipoDocumento: 'NFSE', ArquivoXml: gz('<NFSe/>') }],
    });
    expect(lerLote(corpo)).toEqual([
      { nsu: '7', chaveAcesso: 'abc', tipoDocumento: 'NFSE', xml: '<NFSe/>' },
    ]);
  });

  it('NENHUM_DOCUMENTO_LOCALIZADO encerra a fila', () => {
    expect(lerLote(JSON.stringify({ StatusProcessamento: 'NENHUM_DOCUMENTO_LOCALIZADO' }))).toEqual([]);
  });

  it('REJEICAO vira erro com o motivo do ADN', () => {
    const corpo = JSON.stringify({
      StatusProcessamento: 'REJEICAO',
      Erros: [{ Codigo: 'E2', Descricao: 'CNPJ não autorizado' }],
    });
    expect(() => lerLote(corpo)).toThrow(/E2 CNPJ não autorizado/);
  });
});

describe('AdnDistribuicaoService.paginas', () => {
  function makeService(respostas: Array<{ status: number; corpo: string }>) {
    const accessor = {
      retrieve: vi.fn(async () => ({ content: Buffer.from(''), password: '', metadata: {} })),
    } as unknown as CertificateAccessor;
    vi.spyOn(NFeSigner, 'extractPemFromPkcs12').mockReturnValue({
      privateKeyPem: 'key',
      certificatePem: 'cert',
    });
    const service = new AdnDistribuicaoService(accessor);
    const urls: string[] = [];
    service.requisitar = vi.fn(async (url: string, _agente: https.Agent) => {
      urls.push(url);
      return respostas.shift() ?? { status: 404, corpo: '' };
    });
    return { service, urls };
  }

  const coletar = async (service: AdnDistribuicaoService, nsu: bigint) => {
    const paginas = [];
    for await (const p of service.paginas({
      companyId: 'c1',
      ambiente: AmbienteSefaz.PRODUCAO,
      cnpj: '11.222.333/0001-81',
      aPartirDoNsu: nsu,
      certificateVaultRef: 'cert-1',
      maxPaginas: 10,
    })) {
      paginas.push(p);
    }
    return paginas;
  };

  it('pagina pelo NSU e para no 404', async () => {
    const lote = (nsus: number[]) => ({
      status: 200,
      corpo: JSON.stringify({
        StatusProcessamento: 'DOCUMENTOS_LOCALIZADOS',
        LoteDFe: nsus.map((n) => ({ NSU: n, TipoDocumento: 'NFSE', ArquivoXml: gz('<NFSe/>') })),
      }),
    });
    const { service, urls } = makeService([lote([1, 2]), lote([3])]);

    const paginas = await coletar(service, 0n);

    expect(paginas.map((p) => p.ultimoNsu)).toEqual(['2', '3']);
    expect(urls).toEqual([
      'https://adn.nfse.gov.br/contribuintes/DFe/0?cnpjConsulta=11222333000181&lote=true',
      'https://adn.nfse.gov.br/contribuintes/DFe/3?cnpjConsulta=11222333000181&lote=true',
      'https://adn.nfse.gov.br/contribuintes/DFe/4?cnpjConsulta=11222333000181&lote=true',
    ]);
  });

  it('403 vira erro de certificado', async () => {
    const { service } = makeService([{ status: 403, corpo: '' }]);
    await expect(coletar(service, 0n)).rejects.toThrow(/recusou o certificado/);
  });
});
