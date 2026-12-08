import type { CampoAuxiliar, DadosDanfe } from './leitura';
import type { CanvasElement, Content, ContentTable, TableCell, TDocumentDefinitions } from 'pdfmake/interfaces';
import { modulosCode128C } from './code128';

/** Desenho do DANFE retrato (MOC, Anexo II), com continuação dos itens nas folhas seguintes. */

const CM = 28.3465;
const MARGEM = 0.5 * CM;
const CINZA = '#F2F2F2';

const vazio = (): TableCell => ({ text: '' });

const LINHAS_FINAS = {
  hLineWidth: () => 0.5,
  vLineWidth: () => 0.5,
  paddingLeft: () => 2,
  paddingRight: () => 2,
  paddingTop: () => 1,
  paddingBottom: () => 1,
};

function celula(c: CampoAuxiliar): TableCell {
  return {
    stack: [
      { text: c.rotulo.toUpperCase(), fontSize: 5 },
      { text: c.valor, fontSize: 7, bold: Boolean(c.destaque) },
    ],
    colSpan: c.span ?? 1,
    ...(c.destaque ? { fillColor: CINZA } : {}),
  };
}

/** Grade de `colunas` colunas iguais, com os marcadores de colSpan. */
function grade(linhas: CampoAuxiliar[][], colunas: number): ContentTable {
  const body = linhas.map((l) => {
    const cells: TableCell[] = [];
    for (const c of l) {
      cells.push(celula(c));
      for (let i = 1; i < (c.span ?? 1); i++) cells.push(vazio());
    }
    while (cells.length < colunas) cells.push(vazio());
    return cells;
  });
  return { table: { widths: Array(colunas).fill('*'), body }, layout: LINHAS_FINAS };
}

const secao = (titulo: string): Content => ({ text: titulo, bold: true, fontSize: 6, margin: [0, 4, 0, 1] });

function codigoDeBarras(chave: string, largura: number, altura: number): CanvasElement[] {
  const modulos = modulosCode128C(chave);
  const total = modulos.reduce((s, m) => s + m, 0);
  const passo = largura / total;
  const barras: CanvasElement[] = [];
  let x = 0;
  modulos.forEach((m, i) => {
    if (i % 2 === 0) barras.push({ type: 'rect', x, y: 0, w: m * passo, h: altura, color: '#000000', lineWidth: 0 });
    x += m * passo;
  });
  return barras;
}

const COLUNAS_ITENS: [string, string, 'left' | 'right' | 'center'][] = [
  ['CÓDIGO', 'auto', 'left'],
  ['DESCRIÇÃO DO PRODUTO / SERVIÇO', '*', 'left'],
  ['NCM/SH', 'auto', 'center'],
  ['CST', 'auto', 'center'],
  ['CFOP', 'auto', 'center'],
  ['UN', 'auto', 'center'],
  ['QUANT.', 'auto', 'right'],
  ['VALOR UNIT.', 'auto', 'right'],
  ['VALOR TOTAL', 'auto', 'right'],
  ['B.CÁLC ICMS', 'auto', 'right'],
  ['VALOR ICMS', 'auto', 'right'],
  ['VALOR IPI', 'auto', 'right'],
  ['ALÍQ. ICMS', 'auto', 'right'],
  ['ALÍQ. IPI', 'auto', 'right'],
];

function tabelaItens(d: DadosDanfe): ContentTable {
  const cabecalho: TableCell[] = COLUNAS_ITENS.map(([t, , a]) => ({ text: t, bold: true, fontSize: 5, alignment: a, fillColor: CINZA }));
  const linhas: TableCell[][] = d.itens.map((i) =>
    [i.codigo, i.descricao, i.ncm, i.cst, i.cfop, i.unidade, i.quantidade, i.valorUnitario, i.valorTotal, i.bcIcms, i.valorIcms, i.valorIpi, i.aliquotaIcms, i.aliquotaIpi].map(
      (v, k): TableCell => ({ text: v, fontSize: 6, alignment: COLUNAS_ITENS[k][2] }),
    ),
  );
  return {
    table: { headerRows: 1, widths: COLUNAS_ITENS.map(([, w]) => w), body: [cabecalho, ...linhas] },
    layout: { ...LINHAS_FINAS, hLineWidth: (i: number, node: ContentTable) => (i <= 1 || i === node.table.body.length ? 0.5 : 0.25) },
  };
}

export function definicaoDanfe(d: DadosDanfe): TDocumentDefinitions {
  const larguraUtil = 21 * CM - 2 * MARGEM;
  const larguraBarras = 7.6 * CM;

  const canhoto: Content = {
    table: {
      widths: ['*', '*', 3 * CM],
      body: [
        [
          { text: d.canhoto, fontSize: 6, colSpan: 2 },
          vazio(),
          { stack: [{ text: 'NF-e', bold: true, fontSize: 10 }, { text: `Nº ${d.numero}`, fontSize: 8 }, { text: `SÉRIE ${d.serie}`, fontSize: 8 }], alignment: 'center', rowSpan: 2 },
        ],
        [{ text: 'DATA DE RECEBIMENTO', fontSize: 5, margin: [0, 0, 0, 10] }, { text: 'IDENTIFICAÇÃO E ASSINATURA DO RECEBEDOR', fontSize: 5 }, vazio()],
      ],
    },
    layout: LINHAS_FINAS,
  };
  const picote: Content = { canvas: [{ type: 'line', x1: 0, y1: 4, x2: larguraUtil, y2: 4, dash: { length: 3 }, lineWidth: 0.5 }], margin: [0, 0, 0, 6] };

  const identificacao: Content = {
    table: {
      widths: ['*', 3.2 * CM, larguraBarras + 6],
      body: [
        [
          {
            stack: [{ text: d.emitente.nome, bold: true, fontSize: 9, margin: [0, 0, 0, 3] }, ...d.emitente.linhas.map((l) => ({ text: l, fontSize: 7 }))],
            alignment: 'center',
            rowSpan: 2,
          },
          {
            stack: [
              { text: 'DANFE', bold: true, fontSize: 12 },
              { text: 'Documento Auxiliar da Nota Fiscal Eletrônica', fontSize: 6, margin: [0, 0, 0, 3] },
              { text: d.tipo, bold: true, fontSize: 8, margin: [0, 0, 0, 3] },
              { text: `Nº ${d.numero}`, bold: true, fontSize: 8 },
              { text: `SÉRIE ${d.serie}`, bold: true, fontSize: 8 },
            ],
            alignment: 'center',
            rowSpan: 2,
          },
          { canvas: codigoDeBarras(d.chave, larguraBarras, 1.1 * CM), margin: [1, 2, 0, 2] },
        ],
        [
          vazio(),
          vazio(),
          {
            stack: [
              { text: 'CHAVE DE ACESSO', fontSize: 5 },
              { text: d.chaveFormatada, bold: true, fontSize: 7.5, alignment: 'center', margin: [0, 1, 0, 2] },
              { text: 'Consulta de autenticidade no portal nacional da NF-e www.nfe.fazenda.gov.br/portal ou no site da Sefaz Autorizadora', fontSize: 6, alignment: 'center' },
            ],
          },
        ],
        [
          celula({ rotulo: 'Natureza da Operação', valor: d.naturezaOperacao, span: 2 }),
          vazio(),
          celula({ rotulo: 'Protocolo de Autorização de Uso', valor: d.protocolo }),
        ],
      ],
    },
    layout: LINHAS_FINAS,
  };

  const faturas: Content[] = d.faturas.length
    ? [
        secao('FATURA / DUPLICATAS'),
        {
          table: {
            widths: ['*', '*', '*', '*'],
            body: Array.from({ length: Math.ceil(d.faturas.length / 4) }, (_, i) => {
              const linha = d.faturas.slice(i * 4, i * 4 + 4).map((f): TableCell => ({ text: f, fontSize: 6 }));
              while (linha.length < 4) linha.push(vazio());
              return linha;
            }),
          },
          layout: LINHAS_FINAS,
        },
      ]
    : [];

  const aviso = d.marcaDagua ?? (d.homologacao || d.semAutorizacao ? 'SEM VALOR FISCAL' : null);

  return {
    pageSize: 'A4',
    pageOrientation: 'portrait',
    pageMargins: [MARGEM, MARGEM, MARGEM, MARGEM + 10],
    info: { title: `DANFE ${d.chave}`, subject: 'Documento Auxiliar da Nota Fiscal Eletrônica' },
    defaultStyle: { font: 'Roboto', fontSize: 7, lineHeight: 1.05 },
    ...(aviso ? { watermark: { text: aviso, color: '#A6A6A6', opacity: 0.4, fontSize: 56 } } : {}),
    footer: (pagina, paginas) => ({
      text: `DANFE NF-e Nº ${d.numero} Série ${d.serie} — Folha ${pagina}/${paginas}`,
      fontSize: 6,
      alignment: 'right',
      margin: [MARGEM, 2, MARGEM, 0],
    }),
    content: [
      canhoto,
      picote,
      identificacao,
      grade([d.identificacaoEmitente], 3),
      secao('DESTINATÁRIO / REMETENTE'),
      grade(d.destinatario, 6),
      ...faturas,
      secao('CÁLCULO DO IMPOSTO'),
      grade(d.impostos, 6),
      secao('TRANSPORTADOR / VOLUMES TRANSPORTADOS'),
      grade(d.transporte, 6),
      secao('DADOS DOS PRODUTOS / SERVIÇOS'),
      tabelaItens(d),
      ...(d.issqn ? [secao('CÁLCULO DO ISSQN'), grade([d.issqn], 4)] : []),
      secao('DADOS ADICIONAIS'),
      {
        table: {
          widths: ['*', 6 * CM],
          heights: [3 * CM],
          body: [
            [
              { stack: [{ text: 'INFORMAÇÕES COMPLEMENTARES', fontSize: 5 }, { text: d.informacoesComplementares, fontSize: 6 }] },
              { stack: [{ text: 'RESERVADO AO FISCO', fontSize: 5 }, { text: d.reservadoFisco === '-' ? '' : d.reservadoFisco, fontSize: 6 }] },
            ],
          ],
        },
        layout: LINHAS_FINAS,
      },
    ],
  };
}
