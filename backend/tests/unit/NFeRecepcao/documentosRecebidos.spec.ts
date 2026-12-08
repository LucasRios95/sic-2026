import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import JSZip from 'jszip';
import { describe, expect, it, vi } from 'vitest';

import { TipoDFe } from '@modules/NFeRecepcao/domain/nfe-recepcao-enums';
import {
  CATEGORIA_POR_TIPO,
  tiposDaCategoria,
  valoresDoDocumento,
} from '@modules/NFeRecepcao/domain/valoresDocumento';
import { ReceivedDocument } from '@modules/NFeRecepcao/infra/typeorm/entities/ReceivedDocument';
import { IReceivedDocumentRepository } from '@modules/NFeRecepcao/repositories/IReceivedDocumentRepository';
import {
  ArquivosRecebidosUseCase,
  MAX_PDFS_LOTE,
  nomeBase,
} from '@modules/NFeRecepcao/useCases/ArquivosRecebidos/ArquivosRecebidosUseCase';
import { paraItemDaLista } from '@modules/NFeRecepcao/useCases/ListReceivedDocuments/ListReceivedDocumentsUseCase';
import { servicosTomados } from '@modules/Reports/domain/servicosTomados';
import { GeradorPdfDocumentoAuxiliar } from '@shared/documentoAuxiliar/GeradorDocumentoAuxiliar';

import { makeNfseNacionalXml } from './nfseNacionalFixture';

const NFE_XML = readFileSync(join(__dirname, '../../fixtures/nfe/nfe-valida.xml'), 'utf8');

/** A fixture com frete, seguro, desconto e outras despesas preenchidos. */
const NFE_COM_FRETE = NFE_XML.replace(
  /<vFrete>0\.00<\/vFrete><vSeg>0\.00<\/vSeg><vDesc>0\.00<\/vDesc>/,
  '<vFrete>150.00</vFrete><vSeg>12.30</vSeg><vDesc>40.00</vDesc>',
).replace(/<vOutro>0\.00<\/vOutro>/, '<vOutro>7.70</vOutro>');

const NFSE_RETIDA = makeNfseNacionalXml({
  prestador: '11222333000181',
  tomador: '45997418000153',
}).replace(
  '</vServPrest></valores>',
  '</vServPrest><trib><tribMun><tribISSQN>1</tribISSQN><tpRetISSQN>2</tpRetISSQN></tribMun>' +
    '<tribFed><piscofins><CST>01</CST><vPis>9.75</vPis><vCofins>45.00</vCofins><tpRetPisCofins>1</tpRetPisCofins></piscofins>' +
    '<vRetIRRF>22.50</vRetIRRF><vRetCSLL>15.00</vRetCSLL></tribFed></trib></valores>',
);

const CTE_XML =
  '<cteProc><CTe><infCte Id="CTe35260611222333000181570010000000011000000010">' +
  '<ide><CFOP>6353</CFOP><nCT>77</nCT></ide>' +
  '<vPrest><vTPrest>850.40</vTPrest><vRec>850.40</vRec></vPrest>' +
  '<imp><ICMS><ICMS00><CST>00</CST><vBC>850.40</vBC><pICMS>12.00</pICMS><vICMS>102.05</vICMS></ICMS00></ICMS></imp>' +
  '</infCte></CTe></cteProc>';

function documento(parcial: Partial<ReceivedDocument>): ReceivedDocument {
  return Object.assign(new ReceivedDocument(), {
    id: '0190aaaa-0000-7000-8000-000000000001',
    companyId: 'empresa',
    tipo: TipoDFe.NFE_55,
    numero: '1',
    serie: '1',
    chaveAcesso: '35260611222333000181550010000000011913531871',
    emitenteCnpj: '11222333000181',
    emitenteNome: 'FORNECEDOR LTDA',
    dhEmissao: new Date('2026-06-02T11:39:57Z'),
    valorTotal: '10500.00',
    xmlCompleto: NFE_XML,
    resumoXml: '<resNFe/>',
    ...parcial,
  });
}

describe('categoria do documento recebido', () => {
  it('NF-e é mercadoria, NFS-e é serviço e CT-e é transporte', () => {
    expect(CATEGORIA_POR_TIPO[TipoDFe.NFE_55]).toBe('MERCADORIA');
    expect(CATEGORIA_POR_TIPO[TipoDFe.NFSE_NACIONAL]).toBe('SERVICO');
    expect(CATEGORIA_POR_TIPO[TipoDFe.CTE_57]).toBe('TRANSPORTE');
    expect(tiposDaCategoria('SERVICO').sort()).toEqual([
      TipoDFe.NFSE_MUNICIPAL,
      TipoDFe.NFSE_NACIONAL,
    ]);
  });
});

describe('valoresDoDocumento', () => {
  it('NF-e: frete, seguro, desconto e outras despesas do ICMSTot', () => {
    const v = valoresDoDocumento(TipoDFe.NFE_55, NFE_COM_FRETE);
    expect(v).toMatchObject({
      valorProdutos: '10500.00',
      valorFrete: '150.00',
      valorSeguro: '12.30',
      valorDesconto: '40.00',
      valorOutros: '7.70',
      valorIcms: '1890.00',
      tipoNota: '1',
    });
    expect(v.valorServicos).toBeNull();
  });

  it('NFS-e: ISS retido pelo tomador e retenções federais (PIS/COFINS só com tpRetPisCofins=1)', () => {
    const v = valoresDoDocumento(TipoDFe.NFSE_NACIONAL, NFSE_RETIDA);
    expect(v).toMatchObject({
      valorServicos: '1500.00',
      valorIss: '75.00',
      issRetido: true,
      valorIrrf: '22.50',
      valorPisRetido: '9.75',
      valorCofinsRetido: '45.00',
      valorCsllRetido: '15.00',
      valorLiquido: '1425.00',
      descricaoServico: 'Consultoria',
      codigoServico: '010101',
    });
    // 22,50 + 9,75 + 45,00 + 15,00 + ISS retido 75,00
    expect(v.valorRetencoes).toBe('167.25');
    expect(v.valorFrete).toBeNull();
  });

  it('NFS-e sem grupo de tributos: ISS não retido não é presumido', () => {
    const v = valoresDoDocumento(
      TipoDFe.NFSE_NACIONAL,
      makeNfseNacionalXml({ prestador: '11222333000181', tomador: '45997418000153' }),
    );
    expect(v.issRetido).toBeNull();
    expect(v.valorRetencoes).toBeNull();
  });

  it('CT-e: valor da prestação e ICMS do frete', () => {
    expect(valoresDoDocumento(TipoDFe.CTE_57, CTE_XML)).toMatchObject({
      valorPrestacao: '850.40',
      valorReceber: '850.40',
      valorIcms: '102.05',
      cfop: '6353',
    });
  });

  it('sem XML ou com XML ilegível: tudo nulo', () => {
    expect(valoresDoDocumento(TipoDFe.NFE_55, null).valorFrete).toBeNull();
    expect(valoresDoDocumento(TipoDFe.NFE_55, '<quebrado').valorFrete).toBeNull();
  });
});

describe('item da lista de recebidos', () => {
  it('não leva os XMLs e traz categoria e valores', () => {
    const item = paraItemDaLista(documento({ xmlCompleto: NFE_COM_FRETE }));
    expect(item).not.toHaveProperty('xmlCompleto');
    expect(item).not.toHaveProperty('resumoXml');
    expect(item).toMatchObject({ categoria: 'MERCADORIA', temXmlCompleto: true });
    expect(item.valores.valorFrete).toBe('150.00');
  });
});

describe('servicosTomados', () => {
  it('soma serviços, ISS retido e retenções; NFS-e municipal entra pelo cabeçalho', () => {
    const { rows, totals } = servicosTomados([
      {
        id: 'a',
        tipo: TipoDFe.NFSE_NACIONAL,
        numero: '123',
        data: '10/11/2026',
        prestador: 'PRESTADOR',
        cnpj: '11222333000181',
        uf: 'SP',
        valorTotal: '1500.00',
        xmlCompleto: NFSE_RETIDA,
      },
      {
        id: 'b',
        tipo: TipoDFe.NFSE_MUNICIPAL,
        numero: '9',
        data: '11/11/2026',
        prestador: 'OUTRO',
        cnpj: '45997418000153',
        uf: 'SP',
        valorTotal: '300.00',
        xmlCompleto: null,
      },
    ]);
    expect(rows[0]).toMatchObject({
      issRetido: 'Retido',
      valorRetencoes: '167.25',
      xml: 'Completo',
    });
    expect(rows[1]).toMatchObject({
      valorServicos: '300.00',
      valorLiquido: '300.00',
      xml: 'Municipal',
    });
    expect(totals).toMatchObject({
      notas: 2,
      valorServicos: '1800.00',
      valorIssRetido: '75.00',
      valorLiquido: '1725.00',
      semXml: 1,
    });
  });
});

describe('documento auxiliar a partir do XML', () => {
  const gerador = new GeradorPdfDocumentoAuxiliar();

  it('DANFE da NF-e', async () => {
    const pdf = await gerador.gerar(NFE_XML);
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('DANFSe da NFS-e nacional', async () => {
    const pdf = await gerador.gerar(NFSE_RETIDA);
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('XML que não é NF-e nem NFS-e nacional → 422', async () => {
    await expect(gerador.gerar('<CompNfse><Nfse/></CompNfse>')).rejects.toMatchObject({
      statusCode: 422,
      code: 'DOCUMENTO_AUXILIAR_INDISPONIVEL',
    });
  });
});

describe('ArquivosRecebidosUseCase', () => {
  function useCase(docs: ReceivedDocument[]): ArquivosRecebidosUseCase {
    const repo = {
      findById: vi.fn(async (_c: string, id: string) => docs.find((d) => d.id === id) ?? null),
      findManyByIds: vi.fn(async (_c: string, ids: string[]) =>
        docs.filter((d) => ids.includes(d.id)),
      ),
    } as unknown as IReceivedDocumentRepository;
    return new ArquivosRecebidosUseCase(repo);
  }

  it('nome do arquivo: tipo, número e CNPJ do emitente', () => {
    expect(nomeBase(documento({}))).toBe('NFe-1-11222333000181');
    expect(
      nomeBase(documento({ tipo: TipoDFe.NFSE_NACIONAL, numero: null, chaveAcesso: 'X' })),
    ).toBe('NFSe-X-11222333000181');
  });

  it('XML e PDF de uma nota', async () => {
    const uc = useCase([documento({})]);
    const xml = await uc.xml('empresa', documento({}).id);
    expect(xml.nome).toBe('NFe-1-11222333000181.xml');
    expect(xml.conteudo.toString('utf8')).toBe(NFE_XML);
    const pdf = await uc.pdf('empresa', documento({}).id);
    expect(pdf.tipoConteudo).toBe('application/pdf');
    expect(pdf.conteudo.subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('nota só com o resumo da SEFAZ: 404 explicando a manifestação', async () => {
    const uc = useCase([documento({ xmlCompleto: null })]);
    await expect(uc.xml('empresa', documento({}).id)).rejects.toMatchObject({ statusCode: 404 });
  });

  it('CT-e não tem PDF gerado pelo sistema', async () => {
    const uc = useCase([documento({ tipo: TipoDFe.CTE_57, xmlCompleto: CTE_XML })]);
    await expect(uc.pdf('empresa', documento({}).id)).rejects.toMatchObject({ statusCode: 422 });
  });

  it('lote: XML e PDF no .zip; o que não deu vai no LEIA-ME', async () => {
    const docs = [
      documento({}),
      documento({ id: 'b', numero: '2', xmlCompleto: null }),
      documento({ id: 'c', numero: '3', tipo: TipoDFe.CTE_57, xmlCompleto: CTE_XML }),
    ];
    const zip = await JSZip.loadAsync(
      (await useCase(docs).lote('empresa', ['b', docs[0].id, 'c'], 'ambos')).conteudo,
    );
    expect(Object.keys(zip.files).sort()).toEqual([
      'CTe-3-11222333000181.xml',
      'LEIA-ME.txt',
      'NFe-1-11222333000181.pdf',
      'NFe-1-11222333000181.xml',
    ]);
    const leiame = await zip.file('LEIA-ME.txt')!.async('string');
    expect(leiame).toContain('NFe-2-11222333000181: só temos o resumo');
    expect(leiame).toContain('CTe-3-11222333000181');
  });

  it('lote de PDF tem limite; só XML não', async () => {
    const muitos = Array.from({ length: MAX_PDFS_LOTE + 1 }, (_, i) =>
      documento({ id: `d${i}`, numero: String(i) }),
    );
    const uc = useCase(muitos);
    const ids = muitos.map((d) => d.id);
    await expect(uc.lote('empresa', ids, 'pdf')).rejects.toMatchObject({ code: 'LOTE_PDF_GRANDE' });
    await expect(uc.lote('empresa', ids, 'xml')).resolves.toMatchObject({
      tipoConteudo: 'application/zip',
    });
  });
});
