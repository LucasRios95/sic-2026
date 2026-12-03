import { describe, expect, it } from 'vitest';

import { parseCompraXml } from '@modules/Reports/domain/compraXmlParser';
import {
  type CompraDocumento,
  type DocumentoLido,
  type VinculoProduto,
  chaveVinculo,
  comprasPorProduto,
} from '@modules/Reports/domain/comprasRelatorios';
import { movimentoEstoque, type ProdutoCadastro } from '@modules/Reports/domain/estoqueRelatorio';

function compra(itens: Array<{ cProd: string; qCom: string; vProd: string; vIPI?: string }>): string {
  const dets = itens
    .map(
      (item, i) =>
        `<det nItem="${i + 1}"><prod><cProd>${item.cProd}</cProd><xProd>X</xProd><CFOP>5101</CFOP>` +
        `<uCom>KG</uCom><qCom>${item.qCom}</qCom><vProd>${item.vProd}</vProd></prod>` +
        `<imposto><IPI><IPITrib><vIPI>${item.vIPI ?? '0.00'}</vIPI></IPITrib></IPI></imposto></det>`,
    )
    .join('');
  return `<nfeProc><NFe><infNFe><ide><tpNF>1</tpNF></ide>${dets}<total><ICMSTot><vNF>1</vNF></ICMSTot></total></infNFe></NFe></nfeProc>`;
}

function lido(xml: string | null, overrides: Partial<CompraDocumento> = {}): DocumentoLido {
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
    ...overrides,
  };
  return { doc, xml: xml ? parseCompraXml(xml) : null };
}

const vinculo = (productId: string, fator = '1'): VinculoProduto => ({
  vinculoId: `v-${productId}`,
  productId,
  produtoCodigo: productId,
  produtoDescricao: `Produto ${productId}`,
  produtoUnidade: 'G',
  fatorConversao: fator,
});

const produtos = new Map<string, ProdutoCadastro>([
  ['VINHO', { codigo: 'VINHO', descricao: 'Vinho 750', unidade: 'UN' }],
  ['BASE', { codigo: 'BASE', descricao: 'Vinho base', unidade: 'L' }],
  ['UVA', { codigo: 'UVA', descricao: 'Uva', unidade: 'G' }],
  ['GARRAFA', { codigo: 'GARRAFA', descricao: 'Garrafa', unidade: 'UN' }],
]);

describe('movimentoEstoque', () => {
  // Compra: 10 KG de uva (fator 1000 → 10.000 G) e 100 garrafas; um item sem vínculo.
  const compras = [
    lido(compra([
      { cProd: 'U1', qCom: '10', vProd: '50.00' },
      { cProd: 'G1', qCom: '100', vProd: '200.00', vIPI: '10.00' },
      { cProd: 'X9', qCom: '1', vProd: '1.00' },
    ])),
    lido(null, { id: 'd2' }),
  ];
  const vinculos = new Map([
    [chaveVinculo('11111111000111', 'U1'), vinculo('UVA', '1000')],
    [chaveVinculo('11111111000111', 'G1'), vinculo('GARRAFA')],
  ]);
  // VINHO = 0,75 L de BASE + 1 GARRAFA; BASE = 1200 G de UVA.
  const fichas = [
    { productId: 'VINHO', componentId: 'BASE', quantidade: '0.75' },
    { productId: 'VINHO', componentId: 'GARRAFA', quantidade: '1' },
    { productId: 'BASE', componentId: 'UVA', quantidade: '1200' },
  ];

  const { totals, rows } = movimentoEstoque({
    compras,
    vinculos,
    movimentos: [
      { productId: 'VINHO', tipo: 'SAIDA', unidade: 'UN', quantidade: '8' },
      { productId: 'VINHO', tipo: 'ENTRADA', unidade: 'UN', quantidade: '1' },
      { productId: 'GARRAFA', tipo: 'SAIDA', unidade: 'CX', quantidade: '2' },
    ],
    fichas,
    produtos,
  });
  const linha = (codigo: string) => rows.find((row) => row.codigo === codigo);

  it('soma compras vinculadas com o fator de conversão e o custo do item', () => {
    expect(linha('UVA')).toMatchObject({ comprado: '10000.0000', custoCompras: '50.00', custoMedio: '0.0050' });
    expect(linha('GARRAFA')).toMatchObject({ comprado: '100.0000', custoCompras: '210.00' });
  });

  it('explode a ficha em vários níveis a partir das saídas', () => {
    // 8 vinhos → 6 L de base → 7200 G de uva; 8 garrafas.
    expect(linha('VINHO')).toMatchObject({ saidas: '8.0000', produzido: '8.0000', outrasEntradas: '1.0000', saldo: '1.0000', tipo: 'Produzido' });
    expect(linha('BASE')).toMatchObject({ produzido: '6.0000', consumido: '6.0000', saldo: '0.0000' });
    expect(linha('UVA')).toMatchObject({ consumido: '7200.0000', saldo: '2800.0000', tipo: 'Comprado' });
    // 100 compradas − 8 consumidas − 2 vendidas avulsas.
    expect(linha('GARRAFA')).toMatchObject({ consumido: '8.0000', saidas: '2.0000', saldo: '90.0000' });
  });

  it('totais apontam o que ficou de fora', () => {
    expect(totals).toMatchObject({
      produtos: 4,
      notasCompra: 1,
      semXml: 1,
      comprasSemVinculo: 1,
      unidadeDiferente: 1, // GARRAFA saiu em CX, cadastro em UN
      custoCompras: '260.00',
    });
    expect(rows.map((row) => row.codigo)).toEqual(['BASE', 'GARRAFA', 'UVA', 'VINHO']);
  });
});

describe('comprasPorProduto com vínculo', () => {
  it('mostra o produto do cadastro e a quantidade convertida', () => {
    const compras = [lido(compra([{ cProd: 'U1', qCom: '2.5', vProd: '10.00' }, { cProd: 'X9', qCom: '1', vProd: '1.00' }]))];
    const vinculos = new Map([[chaveVinculo('11111111000111', 'U1'), vinculo('UVA', '1000')]]);
    const { rows, totals } = comprasPorProduto(compras, vinculos);
    expect(rows.find((row) => row.codigo === 'U1')).toMatchObject({
      vinculoId: 'v-UVA',
      produto: 'UVA — Produto UVA',
      quantidadeConvertida: '2500.0000',
      unidadeCadastro: 'G',
    });
    expect(rows.find((row) => row.codigo === 'X9')).toMatchObject({ vinculoId: null, produto: null });
    expect(totals.semVinculo).toBe(1);
  });
});
