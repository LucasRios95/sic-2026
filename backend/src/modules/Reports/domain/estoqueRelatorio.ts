import { type DocumentoLido, type Linha, type Totais, type VinculoProduto, chaveVinculo } from './comprasRelatorios';
import { somaDecimal } from './compraXmlParser';

/** Quantidade movimentada por NF-e emitida pela empresa, já somada por produto e unidade. */
export interface MovimentoNota {
  productId: string;
  tipo: 'ENTRADA' | 'SAIDA';
  unidade: string;
  quantidade: string;
}

export interface ComponenteFicha {
  productId: string;
  componentId: string;
  quantidade: string;
}

export interface ProdutoCadastro {
  codigo: string;
  descricao: string;
  unidade: string;
  ean?: string | null;
  dun?: string | null;
}

/** Quanto foi comprado de cada produto (já convertido pelo fator do vínculo) e a que custo. */
export interface CompraProduto {
  comprado: number;
  custoCompras: string[];
}

/**
 * Compras por produto do cadastro: itens das NF-e de compra com XML completo e vínculo
 * (CNPJ + código do fornecedor), × fator de conversão. Custo = produtos − desconto + ST +
 * IPI + frete + seguro + outras despesas do item. Devolve também os itens sem vínculo.
 */
export function comprasVinculadas(
  compras: DocumentoLido[],
  vinculos: Map<string, VinculoProduto>,
): { porProduto: Map<string, CompraProduto>; semVinculo: Set<string> } {
  const porProduto = new Map<string, CompraProduto>();
  const semVinculo = new Set<string>();
  for (const { doc, xml } of compras) {
    if (!xml) continue;
    for (const item of xml.itens) {
      const vinculo = vinculos.get(chaveVinculo(doc.cnpj, item.codigo));
      if (!vinculo) {
        semVinculo.add(chaveVinculo(doc.cnpj, item.codigo));
        continue;
      }
      let alvo = porProduto.get(vinculo.productId);
      if (!alvo) {
        alvo = { comprado: 0, custoCompras: [] };
        porProduto.set(vinculo.productId, alvo);
      }
      alvo.comprado += Number(item.quantidade) * Number(vinculo.fatorConversao);
      alvo.custoCompras.push(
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
    }
  }
  return { porProduto, semVinculo };
}

/** Custo médio de compra por unidade do cadastro; nulo sem compra no período. */
export function custoMedio(compra: CompraProduto | undefined): number | null {
  if (!compra || compra.comprado <= 0) return null;
  return Number(somaDecimal(compra.custoCompras)) / compra.comprado;
}

interface Acumulado {
  comprado: number;
  custoCompras: string[];
  outrasEntradas: number;
  produzido: number;
  saidas: number;
  consumido: number;
}

/** Profundidade máxima da explosão da ficha (a ficha é salva sem ciclo; isto é só defesa). */
const PROFUNDIDADE_MAXIMA = 10;

/**
 * Movimento de estoque do período por produto (o "Relatório de Estoque" do SIC WEB,
 * generalizado):
 *
 *  - Comprado: itens das NF-e de compra vinculados a um produto, × fator de conversão.
 *  - Outras entradas: NF-e de entrada emitidas pela empresa (devolução de venda, compra
 *    de produtor rural...).
 *  - Saídas: NF-e de saída emitidas (vendas, bonificações, remessas, devoluções de compra).
 *  - Produzido / consumido: produção presumida na venda. Cada saída de um produto com
 *    ficha técnica conta como produzida e consome os componentes na proporção da ficha
 *    (com ficha dentro de ficha, a explosão desce os níveis).
 *  - Saldo do período = comprado + outras entradas + produzido − saídas − consumido.
 *
 * Quantidades das notas emitidas valem na unidade do cadastro; item em outra unidade
 * (CX numa nota de produto cadastrado em UN) entra como está; o produto é contado em
 * `unidadeDiferente` para o usuário conferir.
 */
export function movimentoEstoque(input: {
  compras: DocumentoLido[];
  vinculos: Map<string, VinculoProduto>;
  movimentos: MovimentoNota[];
  fichas: ComponenteFicha[];
  produtos: Map<string, ProdutoCadastro>;
}): { totals: Totais; rows: Linha[] } {
  const acumulados = new Map<string, Acumulado>();
  const acumulado = (productId: string): Acumulado => {
    let item = acumulados.get(productId);
    if (!item) {
      item = { comprado: 0, custoCompras: [], outrasEntradas: 0, produzido: 0, saidas: 0, consumido: 0 };
      acumulados.set(productId, item);
    }
    return item;
  };

  // Compras (NF-e de fornecedores com XML completo).
  const { porProduto, semVinculo } = comprasVinculadas(input.compras, input.vinculos);
  for (const [productId, compra] of porProduto) {
    const alvo = acumulado(productId);
    alvo.comprado += compra.comprado;
    alvo.custoCompras.push(...compra.custoCompras);
  }

  // Ficha técnica indexada pelo produto.
  const fichaPorProduto = new Map<string, ComponenteFicha[]>();
  for (const componente of input.fichas) {
    const lista = fichaPorProduto.get(componente.productId) ?? [];
    lista.push(componente);
    fichaPorProduto.set(componente.productId, lista);
  }

  const explodir = (productId: string, quantidade: number, nivel: number): void => {
    const ficha = fichaPorProduto.get(productId);
    if (!ficha || nivel > PROFUNDIDADE_MAXIMA) return;
    acumulado(productId).produzido += quantidade;
    for (const componente of ficha) {
      const consumo = quantidade * Number(componente.quantidade);
      acumulado(componente.componentId).consumido += consumo;
      explodir(componente.componentId, consumo, nivel + 1);
    }
  };

  // Notas emitidas pela empresa.
  const unidadeDiferente = new Set<string>();
  for (const movimento of input.movimentos) {
    const cadastro = input.produtos.get(movimento.productId);
    if (cadastro && cadastro.unidade.toUpperCase() !== movimento.unidade.toUpperCase()) {
      unidadeDiferente.add(movimento.productId);
    }
    const quantidade = Number(movimento.quantidade);
    if (movimento.tipo === 'ENTRADA') {
      acumulado(movimento.productId).outrasEntradas += quantidade;
    } else {
      acumulado(movimento.productId).saidas += quantidade;
      explodir(movimento.productId, quantidade, 1);
    }
  }

  const q = (value: number): string => value.toFixed(4);
  const rows: Linha[] = Array.from(acumulados.entries())
    .map(([productId, item]) => {
      const cadastro = input.produtos.get(productId);
      const custoCompras = somaDecimal(item.custoCompras);
      const saldo =
        item.comprado + item.outrasEntradas + item.produzido - item.saidas - item.consumido;
      return {
        productId,
        codigo: cadastro?.codigo ?? '',
        descricao: cadastro?.descricao ?? 'Produto não encontrado',
        unidade: cadastro?.unidade ?? '',
        ean: cadastro?.ean ?? null,
        dun: cadastro?.dun ?? null,
        tipo: fichaPorProduto.has(productId) ? 'Produzido' : 'Comprado',
        comprado: q(item.comprado),
        outrasEntradas: q(item.outrasEntradas),
        produzido: q(item.produzido),
        saidas: q(item.saidas),
        consumido: q(item.consumido),
        saldo: q(Math.abs(saldo) < 0.00005 ? 0 : saldo),
        custoCompras,
        custoMedio: item.comprado > 0 ? (Number(custoCompras) / item.comprado).toFixed(4) : null,
      };
    })
    .sort((a, b) => String(a.codigo).localeCompare(String(b.codigo), 'pt-BR', { numeric: true }));

  return {
    totals: {
      produtos: rows.length,
      notasCompra: input.compras.filter(({ xml }) => xml).length,
      semXml: input.compras.filter(({ xml }) => !xml).length,
      comprasSemVinculo: semVinculo.size,
      unidadeDiferente: unidadeDiferente.size,
      custoCompras: somaDecimal(rows.map((row) => row.custoCompras as string)),
    },
    rows,
  };
}
