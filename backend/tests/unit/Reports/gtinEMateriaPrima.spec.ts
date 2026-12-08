import { describe, expect, it } from 'vitest';

import { parseCompraXml } from '@modules/Reports/domain/compraXmlParser';
import {
  type CompraDocumento,
  type DocumentoLido,
  type ProdutoPorGtin,
  type VinculoProduto,
  chaveVinculo,
  comprasPorProduto,
} from '@modules/Reports/domain/comprasRelatorios';
import {
  comprasVinculadas,
  custoMedio,
  type ProdutoCadastro,
} from '@modules/Reports/domain/estoqueRelatorio';
import { materiaPrimaPorProduto } from '@modules/Reports/domain/materiaPrimaRelatorio';

interface Item {
  cProd: string;
  cEAN?: string;
  cEANTrib?: string;
  uCom?: string;
  qCom: string;
  vProd: string;
}

function compra(itens: Item[]): string {
  const dets = itens
    .map(
      (item, i) =>
        `<det nItem="${i + 1}"><prod><cProd>${item.cProd}</cProd>` +
        (item.cEAN !== undefined ? `<cEAN>${item.cEAN}</cEAN>` : '') +
        `<xProd>ITEM ${item.cProd}</xProd><CFOP>5101</CFOP><uCom>${item.uCom ?? 'UN'}</uCom>` +
        `<qCom>${item.qCom}</qCom><vProd>${item.vProd}</vProd>` +
        (item.cEANTrib !== undefined ? `<cEANTrib>${item.cEANTrib}</cEANTrib>` : '') +
        `</prod><imposto/></det>`,
    )
    .join('');
  return `<nfeProc><NFe><infNFe><ide><tpNF>1</tpNF></ide>${dets}<total><ICMSTot><vNF>1</vNF></ICMSTot></total></infNFe></NFe></nfeProc>`;
}

function lido(xml: string): DocumentoLido {
  const doc: CompraDocumento = {
    id: 'd1',
    numero: '1',
    serie: '1',
    data: '01/03/2026',
    dhEmissao: new Date('2026-03-01T12:00:00Z'),
    fornecedor: 'FORNECEDOR',
    cnpj: '11111111000111',
    uf: 'SP',
    status: 'PENDENTE',
    valorTotal: '0',
    xmlCompleto: xml,
  };
  return { doc, xml: parseCompraXml(xml) };
}

describe('EAN e DUN nas compras', () => {
  it('lê cEAN/cEANTrib do item e trata "SEM GTIN" como vazio', () => {
    const xml = parseCompraXml(
      compra([
        { cProd: 'A', cEAN: '7897819894028', cEANTrib: '17897819894025', qCom: '1', vProd: '1' },
        { cProd: 'B', cEAN: 'SEM GTIN', cEANTrib: 'SEM GTIN', qCom: '1', vProd: '1' },
      ]),
    );
    expect(xml.itens[0]).toMatchObject({ ean: '7897819894028', eanTrib: '17897819894025' });
    expect(xml.itens[1]).toMatchObject({ ean: null, eanTrib: null });
  });

  it('mostra o EAN tributável só quando difere e sugere o produto pelo EAN ou pelo DUN', () => {
    const gtins = new Map<string, ProdutoPorGtin>([
      ['7897819894028', { productId: 'p1', codigo: '2002', descricao: 'VINHO', campo: 'EAN' }],
      ['17891000000001', { productId: 'p2', codigo: '9000', descricao: 'CAIXA', campo: 'DUN' }],
    ]);
    const { totals, rows } = comprasPorProduto(
      [
        lido(
          compra([
            { cProd: 'A', cEAN: '7897819894028', cEANTrib: '7897819894028', qCom: '1', vProd: '9' },
            { cProd: 'B', cEAN: 'SEM GTIN', cEANTrib: '17891000000001', qCom: '1', vProd: '8' },
            { cProd: 'C', cEAN: '7890000000001', qCom: '1', vProd: '7' },
          ]),
        ),
      ],
      new Map(),
      gtins,
    );

    const porCodigo = new Map(rows.map((row) => [row.codigo, row]));
    expect(porCodigo.get('A')).toMatchObject({
      ean: '7897819894028',
      eanTrib: null,
      sugestaoProdutoId: 'p1',
      sugestao: '2002 — VINHO (pelo EAN)',
    });
    expect(porCodigo.get('B')).toMatchObject({
      ean: null,
      eanTrib: '17891000000001',
      sugestaoProdutoId: 'p2',
      sugestao: '9000 — CAIXA (pelo DUN)',
    });
    expect(porCodigo.get('C')).toMatchObject({ sugestaoProdutoId: null, sugestao: null });
    expect(totals.comSugestao).toBe(2);
  });

  it('não sugere nada para item já vinculado', () => {
    const gtins = new Map<string, ProdutoPorGtin>([
      ['7897819894028', { productId: 'p1', codigo: '2002', descricao: 'VINHO', campo: 'EAN' }],
    ]);
    const vinculos = new Map<string, VinculoProduto>([
      [
        chaveVinculo('11111111000111', 'A'),
        {
          vinculoId: 'v1',
          productId: 'p9',
          produtoCodigo: '9',
          produtoDescricao: 'OUTRO',
          produtoUnidade: 'UN',
          fatorConversao: '1',
        },
      ],
    ]);
    const { rows } = comprasPorProduto(
      [lido(compra([{ cProd: 'A', cEAN: '7897819894028', qCom: '1', vProd: '9' }]))],
      vinculos,
      gtins,
    );
    expect(rows[0]).toMatchObject({ produtoId: 'p9', sugestaoProdutoId: null });
  });
});

describe('materiaPrimaPorProduto', () => {
  const produtos = new Map<string, ProdutoCadastro>([
    ['vinho', { codigo: '1', descricao: 'VINHO 750', unidade: 'UN' }],
    ['kit', { codigo: '2', descricao: 'KIT 2 VINHOS', unidade: 'UN' }],
    ['suco', { codigo: '3', descricao: 'SUCO', unidade: 'UN' }],
    ['granel', { codigo: '10', descricao: 'VINHO GRANEL', unidade: 'L' }],
    ['garrafa', { codigo: '11', descricao: 'GARRAFA', unidade: 'UN' }],
    ['rolha', { codigo: '12', descricao: 'ROLHA', unidade: 'UN' }],
  ]);
  const fichas = [
    { productId: 'vinho', componentId: 'granel', quantidade: '0.75' },
    { productId: 'vinho', componentId: 'garrafa', quantidade: '1' },
    { productId: 'vinho', componentId: 'rolha', quantidade: '1' },
    { productId: 'kit', componentId: 'vinho', quantidade: '2' },
  ];

  it('explode a ficha em todos os níveis e custa só os insumos', () => {
    const { totals, rows } = materiaPrimaPorProduto({
      saidas: [
        { productId: 'vinho', tipo: 'SAIDA', unidade: 'UN', quantidade: '100' },
        { productId: 'kit', tipo: 'SAIDA', unidade: 'UN', quantidade: '10' },
        { productId: 'suco', tipo: 'SAIDA', unidade: 'UN', quantidade: '5' },
        { productId: 'vinho', tipo: 'ENTRADA', unidade: 'UN', quantidade: '3' },
      ],
      fichas,
      produtos,
      custos: new Map([
        ['granel', 4],
        ['garrafa', 1.5],
      ]),
    });

    const vinho = rows.filter((row) => row.productId === 'vinho');
    expect(vinho.map((row) => [row.componenteCodigo, row.consumo, row.custoEstimado])).toEqual([
      ['10', '75.0000', '300.00'],
      ['11', '100.0000', '150.00'],
      ['12', '100.0000', null],
    ]);

    const kit = rows.filter((row) => row.productId === 'kit');
    expect(kit.map((row) => [row.nivel, row.componenteCodigo, row.tipo, row.consumo, row.quantidadePorUnidade])).toEqual([
      [1, '1', 'Intermediário', '20.0000', '2.000000'],
      [2, '10', 'Insumo', '15.0000', '1.500000'],
      [2, '11', 'Insumo', '20.0000', '2.000000'],
      [2, '12', 'Insumo', '20.0000', '2.000000'],
    ]);
    expect(kit[0].custoEstimado).toBeNull();

    expect(totals).toMatchObject({
      produtos: 2,
      semFicha: 1,
      componentes: 4,
      insumosSemCusto: 1,
      // vinho: 300 + 150; kit: 60 + 30
      custoEstimado: '540.00',
    });
  });

  it('custo médio vem das compras vinculadas convertidas pelo fator', () => {
    const vinculos = new Map<string, VinculoProduto>([
      [
        chaveVinculo('11111111000111', 'G'),
        {
          vinculoId: 'v',
          productId: 'garrafa',
          produtoCodigo: '11',
          produtoDescricao: 'GARRAFA',
          produtoUnidade: 'UN',
          fatorConversao: '12',
        },
      ],
    ]);
    const { porProduto } = comprasVinculadas(
      [lido(compra([{ cProd: 'G', uCom: 'CX', qCom: '10', vProd: '180' }]))],
      vinculos,
    );
    expect(custoMedio(porProduto.get('garrafa'))).toBeCloseTo(1.5);
    expect(custoMedio(undefined)).toBeNull();
  });
});
