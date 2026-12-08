import { type CompraXml, parseCompraXml, somaDecimal } from './compraXmlParser';

/** NF-e recebida como vem do banco, já com a data formatada em horário de Brasília. */
export interface CompraDocumento {
  id: string;
  numero: string | null;
  serie: string | null;
  data: string;
  dhEmissao: Date;
  fornecedor: string;
  cnpj: string;
  uf: string | null;
  status: string;
  valorTotal: string;
  xmlCompleto: string | null;
}

export type Linha = Record<string, string | number | null>;
export type Totais = Record<string, string | number>;

/** Vínculo do item do fornecedor com o produto do cadastro (chave: CNPJ|código). */
export interface VinculoProduto {
  vinculoId: string;
  productId: string;
  produtoCodigo: string;
  produtoDescricao: string;
  produtoUnidade: string;
  fatorConversao: string;
}

export const chaveVinculo = (cnpj: string, codigo: string): string => `${cnpj}|${codigo}`;

/** Produto do cadastro achado pelo EAN ou DUN — sugestão de vínculo para o item comprado. */
export interface ProdutoPorGtin {
  productId: string;
  codigo: string;
  descricao: string;
  /** Qual código do cadastro bateu: o EAN (unidade) ou o DUN (caixa). */
  campo: 'EAN' | 'DUN';
}

export interface DocumentoLido {
  doc: CompraDocumento;
  xml: CompraXml | null;
}

/**
 * Lê o XML de cada nota. Nota sem XML completo (só o resumo da SEFAZ, antes da
 * manifestação) ou com XML ilegível segue com `xml: null`: entra nos totais pelo valor
 * do cabeçalho, mas sem tributos nem itens. NF-e de entrada emitida pelo próprio
 * fornecedor (tpNF=0) não é compra nossa e sai do relatório.
 */
export function lerCompras(docs: CompraDocumento[]): DocumentoLido[] {
  return docs
    .map((doc) => ({ doc, xml: lerXml(doc.xmlCompleto) }))
    .filter(({ xml }) => xml?.tipoNota !== '0');
}

function lerXml(xml: string | null): CompraXml | null {
  if (!xml) return null;
  try {
    return parseCompraXml(xml);
  } catch {
    return null;
  }
}

/** Compras por nota: uma linha por NF-e recebida, com os tributos do XML. */
export function comprasPorNota(lidos: DocumentoLido[]): { totals: Totais; rows: Linha[] } {
  const rows: Linha[] = lidos.map(({ doc, xml }) => {
    const t = xml?.totais;
    return {
      id: doc.id,
      numero: doc.numero,
      serie: doc.serie,
      data: doc.data,
      fornecedor: doc.fornecedor,
      cnpj: doc.cnpj,
      uf: doc.uf,
      cfops: xml ? xml.cfops.join(', ') : null,
      baseIcms: t?.baseIcms ?? null,
      valorIcms: t?.valorIcms ?? null,
      valorIcmsSt: t?.valorIcmsSt ?? null,
      valorIpi: t?.valorIpi ?? null,
      valorPis: t?.valorPis ?? null,
      valorCofins: t?.valorCofins ?? null,
      valorFrete: t?.valorFrete ?? null,
      valorSeguro: t?.valorSeguro ?? null,
      valorOutros: t?.valorOutros ?? null,
      valorDesconto: t?.valorDesconto ?? null,
      valorProdutos: t?.valorProdutos ?? null,
      valorTotal: doc.valorTotal,
      xml: xml ? 'Completo' : 'Só resumo',
      temXml: xml ? 1 : 0,
      status: doc.status,
    };
  });

  const soma = (key: string): string => somaDecimal(rows.map((row) => row[key] as string | null));
  return {
    totals: {
      notas: rows.length,
      semXml: rows.filter((row) => row.xml !== 'Completo').length,
      valorProdutos: soma('valorProdutos'),
      valorIcms: soma('valorIcms'),
      valorIcmsSt: soma('valorIcmsSt'),
      valorIpi: soma('valorIpi'),
      valorFrete: soma('valorFrete'),
      valorTotal: soma('valorTotal'),
    },
    rows,
  };
}

interface AcumuladoProduto {
  fornecedor: string;
  cnpj: string;
  codigo: string;
  descricao: string;
  ean: string | null;
  eanTrib: string | null;
  ncm: string | null;
  unidade: string;
  notas: Set<string>;
  quantidade: string[];
  valorProdutos: string[];
  descontos: string[];
  valorIcmsSt: string[];
  valorIpi: string[];
  valorFrete: string[];
  custo: string[];
  ultima: Date;
  ultimaData: string;
}

/**
 * Compras por produto: soma os itens das notas com XML completo. O produto é o do
 * fornecedor (código e unidade dele): a nota de entrada não tem vínculo com o cadastro
 * de produtos, então o mesmo item comprado de dois fornecedores aparece em duas linhas.
 *
 * Custo total = produtos − desconto + ST + IPI + frete + seguro + outras despesas,
 * ou seja, a parte do valor da nota que cabe ao item.
 *
 * EAN e EAN tributável são os do XML do fornecedor (cEAN/cEANTrib). Item ainda sem
 * vínculo cujo código bate com o EAN ou o DUN de um produto do cadastro sai com a
 * sugestão desse produto.
 */
export function comprasPorProduto(
  lidos: DocumentoLido[],
  vinculos: Map<string, VinculoProduto> = new Map(),
  produtosPorGtin: Map<string, ProdutoPorGtin> = new Map(),
): { totals: Totais; rows: Linha[] } {
  const grupos = new Map<string, AcumuladoProduto>();

  for (const { doc, xml } of lidos) {
    if (!xml) continue;
    for (const item of xml.itens) {
      const chave = `${doc.cnpj}|${item.codigo}|${item.unidade}`;
      let grupo = grupos.get(chave);
      if (!grupo) {
        grupo = {
          fornecedor: doc.fornecedor,
          cnpj: doc.cnpj,
          codigo: item.codigo,
          descricao: item.descricao,
          ean: item.ean,
          eanTrib: item.eanTrib,
          ncm: item.ncm,
          unidade: item.unidade,
          notas: new Set(),
          quantidade: [],
          valorProdutos: [],
          descontos: [],
          valorIcmsSt: [],
          valorIpi: [],
          valorFrete: [],
          custo: [],
          ultima: doc.dhEmissao,
          ultimaData: doc.data,
        };
        grupos.set(chave, grupo);
      }
      grupo.notas.add(doc.id);
      grupo.quantidade.push(item.quantidade);
      grupo.valorProdutos.push(item.valorProdutos);
      grupo.descontos.push(item.valorDesconto);
      grupo.valorIcmsSt.push(item.valorIcmsSt);
      grupo.valorIpi.push(item.valorIpi);
      grupo.valorFrete.push(item.valorFrete);
      grupo.custo.push(
        somaDecimal([
          item.valorProdutos,
          `-${item.valorDesconto}`,
          item.valorIcmsSt,
          item.valorIpi,
          item.valorFrete,
          item.valorSeguro,
          item.valorOutros,
        ]),
      );
      if (doc.dhEmissao >= grupo.ultima) {
        // Descrição, NCM e códigos de barras da compra mais recente (o que veio preenchido).
        grupo.ultima = doc.dhEmissao;
        grupo.ultimaData = doc.data;
        grupo.descricao = item.descricao;
        grupo.ncm = item.ncm;
        grupo.ean = item.ean ?? grupo.ean;
        grupo.eanTrib = item.eanTrib ?? grupo.eanTrib;
      } else {
        grupo.ean ??= item.ean;
        grupo.eanTrib ??= item.eanTrib;
      }
    }
  }

  const linhas = Array.from(grupos.values()).map((grupo) => {
    const quantidade = somaDecimal(grupo.quantidade, 4);
    const valorProdutos = somaDecimal(grupo.valorProdutos);
    const vinculo = vinculos.get(chaveVinculo(grupo.cnpj, grupo.codigo));
    const sugestao = vinculo
      ? undefined
      : [grupo.ean, grupo.eanTrib]
          .map((codigo) => (codigo ? produtosPorGtin.get(codigo) : undefined))
          .find((produto) => produto !== undefined);
    return {
      fornecedor: grupo.fornecedor,
      cnpj: grupo.cnpj,
      codigo: grupo.codigo,
      descricao: grupo.descricao,
      ean: grupo.ean,
      eanTrib: grupo.eanTrib !== grupo.ean ? grupo.eanTrib : null,
      ncm: grupo.ncm,
      unidade: grupo.unidade,
      notas: grupo.notas.size,
      quantidade,
      precoMedio:
        Number(quantidade) > 0 ? (Number(valorProdutos) / Number(quantidade)).toFixed(2) : null,
      valorProdutos,
      descontos: somaDecimal(grupo.descontos),
      valorIcmsSt: somaDecimal(grupo.valorIcmsSt),
      valorIpi: somaDecimal(grupo.valorIpi),
      valorFrete: somaDecimal(grupo.valorFrete),
      custoTotal: somaDecimal(grupo.custo),
      ultimaCompra: grupo.ultimaData,
      vinculoId: vinculo?.vinculoId ?? null,
      produtoId: vinculo?.productId ?? null,
      produto: vinculo ? `${vinculo.produtoCodigo} — ${vinculo.produtoDescricao}` : null,
      fatorConversao: vinculo?.fatorConversao ?? null,
      quantidadeConvertida: vinculo
        ? (Number(quantidade) * Number(vinculo.fatorConversao)).toFixed(4)
        : null,
      unidadeCadastro: vinculo?.produtoUnidade ?? null,
      sugestaoProdutoId: sugestao?.productId ?? null,
      sugestao: sugestao
        ? `${sugestao.codigo} — ${sugestao.descricao} (pelo ${sugestao.campo})`
        : null,
    };
  });

  linhas.sort((a, b) => Number(b.custoTotal) - Number(a.custoTotal));
  const custoGeral = somaDecimal(linhas.map((linha) => linha.custoTotal));
  const rows: Linha[] = linhas.map((linha, index) => ({
    posicao: index + 1,
    ...linha,
    participacao:
      Number(custoGeral) > 0
        ? ((Number(linha.custoTotal) / Number(custoGeral)) * 100).toFixed(2)
        : '0.00',
  }));

  return {
    totals: {
      produtos: rows.length,
      semVinculo: rows.filter((row) => !row.vinculoId).length,
      comSugestao: rows.filter((row) => row.sugestaoProdutoId).length,
      notas: lidos.filter(({ xml }) => xml).length,
      semXml: lidos.filter(({ xml }) => !xml).length,
      valorProdutos: somaDecimal(linhas.map((linha) => linha.valorProdutos)),
      custoTotal: custoGeral,
    },
    rows,
  };
}
