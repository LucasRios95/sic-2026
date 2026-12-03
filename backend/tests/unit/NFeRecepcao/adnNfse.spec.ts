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
  type Passo = { status: number; corpo: string } | Error;

  function makeService(respostas: Passo[]) {
    const accessor = {
      retrieve: vi.fn(async () => ({ content: Buffer.from(''), password: '', metadata: {} })),
    } as unknown as CertificateAccessor;
    vi.spyOn(NFeSigner, 'extractPemFromPkcs12').mockReturnValue({
      privateKeyPem: 'key',
      certificatePem: 'cert',
    });
    const service = new AdnDistribuicaoService(accessor);
    const urls: string[] = [];
    service.esperasEntreTentativas = [0, 0];
    service.requisitar = vi.fn(async (url: string, _agente: https.Agent) => {
      urls.push(url);
      const passo = respostas.shift() ?? { status: 404, corpo: '' };
      if (passo instanceof Error) throw passo;
      return passo;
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

  const umLote = {
    status: 200,
    corpo: JSON.stringify({
      StatusProcessamento: 'DOCUMENTOS_LOCALIZADOS',
      LoteDFe: [{ NSU: 7, TipoDocumento: 'NFSE', ArquivoXml: gz('<NFSe/>') }],
    }),
  };
  const erroRede = (code: string) => Object.assign(new Error(`socket ${code}`), { code });

  it('repete a mesma página após queda de conexão e 503', async () => {
    const { service, urls } = makeService([erroRede('ECONNRESET'), { status: 503, corpo: '' }, umLote]);

    const paginas = await coletar(service, 0n);

    expect(paginas.map((p) => p.ultimoNsu)).toEqual(['7']);
    expect(urls.slice(0, 3).every((u) => u.includes('/DFe/0?'))).toBe(true);
  });

  it('desiste após 3 tentativas com instabilidade persistente', async () => {
    const { service, urls } = makeService([
      { status: 503, corpo: '' },
      { status: 502, corpo: '' },
      { status: 504, corpo: '' },
    ]);
    await expect(coletar(service, 0n)).rejects.toThrow(/instável \(HTTP 504 em 3 tentativas\)/);
    expect(urls).toHaveLength(3);
  });

  it('timeout repetido vira erro de comunicação com o número de tentativas', async () => {
    const { service } = makeService([erroRede('ETIMEDOUT'), erroRede('ETIMEDOUT'), erroRede('ETIMEDOUT')]);
    await expect(coletar(service, 0n)).rejects.toThrow(/3 tentativas/);
  });

  it('não repete handshake recusado nem 403', async () => {
    const tls = makeService([erroRede('ERR_SSL_TLSV1_ALERT_UNKNOWN_CA')]);
    await expect(coletar(tls.service, 0n)).rejects.toThrow(/handshake/);
    expect(tls.urls).toHaveLength(1);

    const auth = makeService([{ status: 403, corpo: '' }]);
    await expect(coletar(auth.service, 0n)).rejects.toThrow(/recusou o certificado/);
    expect(auth.urls).toHaveLength(1);
  });
});
