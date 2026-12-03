import { describe, expect, it } from 'vitest';

import { parseCompraXml, somaDecimal } from '@modules/Reports/domain/compraXmlParser';
import {
  type CompraDocumento,
  comprasPorNota,
  comprasPorProduto,
  lerCompras,
} from '@modules/Reports/domain/comprasRelatorios';

interface ItemXml {
  cProd: string;
  xProd: string;
  cfop?: string;
  uCom?: string;
  qCom: string;
  vProd: string;
  vDesc?: string;
  vFrete?: string;
  vICMS?: string;
  vICMSST?: string;
  vIPI?: string;
}

function procNFe(itens: ItemXml[], opts: { tpNF?: string; vNF?: string } = {}): string {
  const dets = itens
    .map(
      (item, index) =>
        `<det nItem="${index + 1}"><prod><cProd>${item.cProd}</cProd><xProd>${item.xProd}</xProd>` +
        `<NCM>22042100</NCM><CFOP>${item.cfop ?? '6102'}</CFOP><uCom>${item.uCom ?? 'CX'}</uCom>` +
        `<qCom>${item.qCom}</qCom><vProd>${item.vProd}</vProd>` +
        (item.vFrete ? `<vFrete>${item.vFrete}</vFrete>` : '') +
        (item.vDesc ? `<vDesc>${item.vDesc}</vDesc>` : '') +
        `</prod><imposto><ICMS><ICMS10><orig>0</orig><CST>10</CST>` +
        `<vICMS>${item.vICMS ?? '0.00'}</vICMS><vICMSST>${item.vICMSST ?? '0.00'}</vICMSST>` +
        `</ICMS10></ICMS><IPI><cEnq>999</cEnq><IPITrib><CST>50</CST><vIPI>${item.vIPI ?? '0.00'}</vIPI>` +
        `</IPITrib></IPI></imposto></det>`,
    )
    .join('');
  return (
    `<?xml version="1.0" encoding="UTF-8"?><nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">` +
    `<NFe><infNFe Id="NFe35260611222333000181550010000000011913531871" versao="4.00">` +
    `<ide><nNF>1</nNF><tpNF>${opts.tpNF ?? '1'}</tpNF></ide>${dets}` +
    `<total><ICMSTot><vBC>100.00</vBC><vICMS>12.00</vICMS><vBCST>150.00</vBCST><vST>6.00</vST>` +
    `<vProd>100.00</vProd><vFrete>10.00</vFrete><vSeg>0.00</vSeg><vDesc>0.00</vDesc><vIPI>5.00</vIPI>` +
    `<vPIS>0.65</vPIS><vCOFINS>3.00</vCOFINS><vOutro>0.00</vOutro><vNF>${opts.vNF ?? '121.00'}</vNF>` +
    `</ICMSTot></total></infNFe></NFe></nfeProc>`
  );
}

function doc(overrides: Partial<CompraDocumento> = {}): CompraDocumento {
  return {
    id: 'd1',
    numero: '1',
    serie: '1',
    data: '10/03/2026',
    dhEmissao: new Date('2026-03-10T12:00:00Z'),
    fornecedor: 'FORNECEDOR A',
    cnpj: '11222333000181',
    uf: 'SP',
    status: 'PENDENTE',
    valorTotal: '121.00',
    xmlCompleto: null,
    ...overrides,
  };
}

describe('parseCompraXml', () => {
  it('lê totais, CFOPs e tributos por item mantendo o código com zeros à esquerda', () => {
    const xml = parseCompraXml(
      procNFe([
        { cProd: '000123', xProd: 'GARRAFA', qCom: '10.0000', vProd: '60.00', vICMSST: '4.00', vIPI: '3.00' },
        { cProd: '000124', xProd: 'ROLHA', cfop: '6401', qCom: '20.0000', vProd: '40.00', vFrete: '10.00' },
      ]),
    );

    expect(xml.tipoNota).toBe('1');
    expect(xml.cfops).toEqual(['6102', '6401']);
    expect(xml.totais).toMatchObject({
      baseIcms: '100.00',
      valorIcms: '12.00',
      valorIcmsSt: '6.00',
      valorIpi: '5.00',
      valorPis: '0.65',
      valorCofins: '3.00',
      valorFrete: '10.00',
      valorProdutos: '100.00',
      valorTotal: '121.00',
      valorIbs: '0.00',
    });
    expect(xml.itens[0]).toMatchObject({
      codigo: '000123',
      quantidade: '10.0000',
      valorIcmsSt: '4.00',
      valorIpi: '3.00',
    });
    expect(xml.itens[1]).toMatchObject({ codigo: '000124', valorFrete: '10.00', valorIpi: '0.00' });
  });

  it('nota de um item só também vira lista', () => {
    const xml = parseCompraXml(procNFe([{ cProd: '1', xProd: 'X', qCom: '1', vProd: '1.00' }]));
    expect(xml.itens).toHaveLength(1);
  });
});

describe('somaDecimal', () => {
  it('soma sem erro de ponto flutuante', () => {
    expect(somaDecimal(['0.10', '0.20'])).toBe('0.30');
    expect(somaDecimal(['1.0005', '2.0005'], 4)).toBe('3.0010');
    expect(somaDecimal(['10.00', '-2.50', null])).toBe('7.50');
  });
});

describe('relatórios de compras', () => {
  const comXml = doc({
    id: 'd1',
    xmlCompleto: procNFe([
      { cProd: '000123', xProd: 'GARRAFA', qCom: '10', vProd: '60.00', vICMSST: '4.00', vIPI: '3.00' },
      { cProd: '000124', xProd: 'ROLHA', qCom: '20', vProd: '40.00', vFrete: '10.00', vDesc: '2.00' },
    ]),
  });
  const segundaCompra = doc({
    id: 'd2',
    numero: '2',
    data: '20/03/2026',
    dhEmissao: new Date('2026-03-20T12:00:00Z'),
    valorTotal: '30.00',
    xmlCompleto: procNFe([{ cProd: '000123', xProd: 'GARRAFA 750ML', qCom: '5', vProd: '30.00' }], {
      vNF: '30.00',
    }),
  });
  const soResumo = doc({ id: 'd3', numero: '3', valorTotal: '50.00', xmlCompleto: null });
  const xmlQuebrado = doc({ id: 'd4', numero: '4', valorTotal: '9.00', xmlCompleto: '<nfeProc>' });
  const entradaDoFornecedor = doc({
    id: 'd5',
    numero: '5',
    xmlCompleto: procNFe([{ cProd: '9', xProd: 'Y', qCom: '1', vProd: '1.00' }], { tpNF: '0' }),
  });

  const lidos = lerCompras([comXml, segundaCompra, soResumo, xmlQuebrado, entradaDoFornecedor]);

  it('ignora NF-e de entrada emitida pelo fornecedor (tpNF=0)', () => {
    expect(lidos.map(({ doc: d }) => d.id)).toEqual(['d1', 'd2', 'd3', 'd4']);
  });

  it('por nota: tributos do XML; sem XML entra só pelo valor do cabeçalho', () => {
    const { totals, rows } = comprasPorNota(lidos);

    expect(rows[0]).toMatchObject({ numero: '1', cfops: '6102', valorIpi: '5.00', xml: 'Completo' });
    expect(rows[2]).toMatchObject({ numero: '3', valorIpi: null, valorTotal: '50.00', xml: 'Só resumo' });
    expect(rows[3]).toMatchObject({ numero: '4', xml: 'Só resumo' });
    expect(totals).toMatchObject({
      notas: 4,
      semXml: 2,
      valorTotal: '210.00',
      valorIpi: '10.00',
    });
  });

  it('por produto: agrupa por fornecedor + código + unidade e calcula o custo', () => {
    const { totals, rows } = comprasPorProduto(lidos);

    const garrafa = rows.find((row) => row.codigo === '000123');
    expect(garrafa).toMatchObject({
      notas: 2,
      quantidade: '15.0000',
      valorProdutos: '90.00',
      precoMedio: '6.00',
      valorIcmsSt: '4.00',
      valorIpi: '3.00',
      // 60 + 4 + 3 (1ª nota) + 30 (2ª nota)
      custoTotal: '97.00',
      // descrição da compra mais recente
      descricao: 'GARRAFA 750ML',
      ultimaCompra: '20/03/2026',
    });

    const rolha = rows.find((row) => row.codigo === '000124');
    // 40 − 2 de desconto + 10 de frete
    expect(rolha).toMatchObject({ custoTotal: '48.00', descontos: '2.00' });

    expect(rows[0].codigo).toBe('000123');
    expect(rows[0].posicao).toBe(1);
    expect(totals).toMatchObject({ produtos: 2, notas: 2, semXml: 2, custoTotal: '145.00' });
  });
});
