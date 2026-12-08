import type { BlocoAuxiliar, CampoAuxiliar, DadosDanfse } from './leitura';
import type { Content, TableCell, TDocumentDefinitions } from 'pdfmake/interfaces';

/**
 * Desenho do DANFSe v2.0 (NT 008, Anexo I): A4 retrato, página única, grade de
 * 4 colunas de 5,10 cm. Medidas em pontos (1 cm = 28,35 pt).
 */

const CM = 28.3465;
const MARGEM = 0.3 * CM;
const CINZA = '#F2F2F2'; // sombreamento de 5% (2.2.3)

const vazio = (): TableCell => ({ text: '' });

function rotuloValor(c: CampoAuxiliar, tamanhoRotulo: number): Content[] {
  const valor = { text: c.valor, fontSize: 7 };
  return c.rotulo ? [{ text: c.rotulo, bold: true, fontSize: tamanhoRotulo }, valor] : [valor];
}

/** Linha da grade: células com colSpan seguidas dos marcadores que o pdfmake exige. */
function linha(campos: CampoAuxiliar[], tamanhoRotulo = 6, inicio: TableCell[] = []): TableCell[] {
  const celulas: TableCell[] = [...inicio];
  for (const c of campos) {
    const span = c.span ?? 1;
    celulas.push({ stack: rotuloValor(c, tamanhoRotulo), colSpan: span, ...(c.destaque ? { fillColor: CINZA } : {}) });
    for (let i = 1; i < span; i++) celulas.push(vazio());
  }
  while (celulas.length < 4) celulas.push(vazio());
  return celulas;
}

function linhasDoBloco(b: BlocoAuxiliar): TableCell[][] {
  if (b.mensagem) return [[{ text: b.mensagem, bold: true, fontSize: 7, colSpan: 4, margin: [0, 1, 0, 1] }, vazio(), vazio(), vazio()]];
  const titulo: TableCell = { text: b.titulo, bold: true, fontSize: 7, fillColor: CINZA };
  return b.linhas.map((l, i) => linha(l, 6, i === 0 ? [titulo] : []));
}

export function definicaoDanfse(d: DadosDanfse, logo: Buffer | null): TDocumentDefinitions {
  const cabecalho: TableCell[] = [
    logo
      ? { image: `data:image/png;base64,${logo.toString('base64')}`, width: 4 * CM, margin: [2, 4, 0, 0], fillColor: CINZA }
      : { text: 'NFS-e', bold: true, fontSize: 16, color: '#4E8A5B', margin: [2, 6, 0, 0], fillColor: CINZA },
    {
      stack: [
        { text: 'DANFSe v2.0', bold: true, fontSize: 9 },
        { text: 'Documento Auxiliar da NFS-e', bold: true, fontSize: 9 },
        ...(d.homologacao ? [{ text: 'NFS-e SEM VALIDADE JURÍDICA', bold: true, fontSize: 9, color: '#FF0000' }] : []),
      ],
      alignment: 'center',
      colSpan: 2,
      margin: [0, 4, 0, 0],
      fillColor: CINZA,
    },
    vazio(),
    {
      stack: [
        ...(d.cabecalho.municipio ? [{ text: d.cabecalho.municipio, fontSize: 8 }] : []),
        { text: d.cabecalho.ambienteGerador, fontSize: 6 },
        { text: d.cabecalho.tipoAmbiente, fontSize: 6 },
      ],
      margin: [0, 2, 0, 0],
      fillColor: CINZA,
    },
  ];

  const qr: TableCell = {
    stack: [
      { qr: d.urlConsulta, fit: 1.75 * CM, alignment: 'center', margin: [0, 2, 0, 2] },
      {
        text: 'A autenticidade desta NFS-e pode ser verificada pela leitura deste código QR ou pela consulta da chave de acesso no portal nacional da NFS-e',
        fontSize: 6,
        alignment: 'center',
      },
    ],
    rowSpan: d.identificacao.length,
  };
  const identificacao = d.identificacao.map((l, i) => {
    const celulas = linha(l, 7);
    celulas[3] = i === 0 ? qr : vazio();
    return celulas;
  });
  // "Emitente da NFS-e" com fundo cinza (2.2.3).
  const emitente = identificacao[identificacao.length - 1]?.[0];
  if (emitente && typeof emitente === 'object') Object.assign(emitente, { fillColor: CINZA });

  const corpo: TableCell[][] = [
    cabecalho,
    ...identificacao,
    ...d.blocos.flatMap(linhasDoBloco),
    [{ text: 'INFORMAÇÕES COMPLEMENTARES', bold: true, fontSize: 7, colSpan: 4, fillColor: CINZA }, vazio(), vazio(), vazio()],
    [{ text: d.informacoesComplementares, fontSize: 7, colSpan: 4 }, vazio(), vazio(), vazio()],
  ];

  return {
    pageSize: 'A4',
    pageOrientation: 'portrait',
    pageMargins: [MARGEM, MARGEM, MARGEM, MARGEM],
    info: { title: `DANFSe ${d.chave}`, subject: 'Documento Auxiliar da NFS-e' },
    defaultStyle: { font: 'Roboto', fontSize: 7, lineHeight: 1.05 },
    ...(d.marcaDagua ? { watermark: { text: d.marcaDagua, color: '#A6A6A6', opacity: 0.5, fontSize: 60 } } : {}),
    // Borda da página com 1 pt (2.2.3).
    background: (_pagina, tamanho) => ({
      canvas: [{ type: 'rect', x: MARGEM - 1, y: MARGEM - 1, w: tamanho.width - 2 * MARGEM + 2, h: tamanho.height - 2 * MARGEM + 2, lineWidth: 1 }],
    }),
    content: [
      {
        // Informações complementares ficam com a altura que sobra do modelo (2.3), sem passar de uma página.
        table: { widths: ['*', '*', '*', '*'], body: corpo, heights: (i: number) => (i === corpo.length - 1 ? 4 * CM : 'auto') },
        layout: {
          hLineWidth: () => 0.5,
          vLineWidth: () => 0.5,
          paddingLeft: () => 3,
          paddingRight: () => 3,
          paddingTop: () => 1.5,
          paddingBottom: () => 1.5,
        },
      },
    ],
  };
}
