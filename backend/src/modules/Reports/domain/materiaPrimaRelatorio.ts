import { type Linha, type Totais } from './comprasRelatorios';
import { somaDecimal } from './compraXmlParser';
import {
  type ComponenteFicha,
  type MovimentoNota,
  type ProdutoCadastro,
} from './estoqueRelatorio';

/** Profundidade máxima da explosão da ficha (a ficha é salva sem ciclo; isto é só defesa). */
const PROFUNDIDADE_MAXIMA = 10;

interface Consumo {
  componentId: string;
  /** Nível mais raso em que o componente aparece (1 = direto na ficha do produto). */
  nivel: number;
  quantidade: number;
}

/**
 * Matéria-prima por produto (o "Matéria Prima por Produto" do SIC WEB, que no legado
 * nunca chegou a ler a ficha técnica): para cada produto com ficha que saiu no período,
 * quanto de cada componente foi consumido, em todos os níveis da ficha.
 *
 *  - Saída: a mesma do relatório de estoque (NF-e de saída emitidas, fora simples
 *    faturamento e serviço), somada por produto.
 *  - Consumo = quantidade que saiu × quantidade da ficha (multiplicada pelos níveis).
 *  - Custo estimado = consumo × custo médio de compra do componente no período. Só nos
 *    insumos (componentes sem ficha própria): o custo de um intermediário já está nos
 *    insumos dele, somar os dois contaria em dobro.
 */
export function materiaPrimaPorProduto(input: {
  saidas: MovimentoNota[];
  fichas: ComponenteFicha[];
  produtos: Map<string, ProdutoCadastro>;
  custos: Map<string, number | null>;
}): { totals: Totais; rows: Linha[] } {
  const fichaPorProduto = new Map<string, ComponenteFicha[]>();
  for (const componente of input.fichas) {
    const lista = fichaPorProduto.get(componente.productId) ?? [];
    lista.push(componente);
    fichaPorProduto.set(componente.productId, lista);
  }

  // Saídas somadas por produto (todas as unidades; unidade diferente do cadastro é avisada).
  const saidaPorProduto = new Map<string, number>();
  const unidadeDiferente = new Set<string>();
  for (const saida of input.saidas) {
    if (saida.tipo !== 'SAIDA') continue;
    const cadastro = input.produtos.get(saida.productId);
    if (cadastro && cadastro.unidade.toUpperCase() !== saida.unidade.toUpperCase()) {
      unidadeDiferente.add(saida.productId);
    }
    saidaPorProduto.set(
      saida.productId,
      (saidaPorProduto.get(saida.productId) ?? 0) + Number(saida.quantidade),
    );
  }

  const produtoInfo = (productId: string): ProdutoCadastro =>
    input.produtos.get(productId) ?? {
      codigo: '',
      descricao: 'Produto não encontrado',
      unidade: '',
    };

  const rows: Linha[] = [];
  let semFicha = 0;
  const componentesDistintos = new Set<string>();
  const insumosSemCusto = new Set<string>();
  const custosEstimados: string[] = [];

  const produtosOrdenados = Array.from(saidaPorProduto.entries()).sort(([a], [b]) =>
    produtoInfo(a).codigo.localeCompare(produtoInfo(b).codigo, 'pt-BR', { numeric: true }),
  );

  for (const [productId, quantidadeSaida] of produtosOrdenados) {
    if (!fichaPorProduto.has(productId)) {
      semFicha++;
      continue;
    }

    const consumos = new Map<string, Consumo>();
    const explodir = (id: string, quantidade: number, nivel: number): void => {
      if (nivel > PROFUNDIDADE_MAXIMA) return;
      for (const componente of fichaPorProduto.get(id) ?? []) {
        const consumo = quantidade * Number(componente.quantidade);
        const atual = consumos.get(componente.componentId);
        if (atual) {
          atual.quantidade += consumo;
          atual.nivel = Math.min(atual.nivel, nivel);
        } else {
          consumos.set(componente.componentId, {
            componentId: componente.componentId,
            nivel,
            quantidade: consumo,
          });
        }
        explodir(componente.componentId, consumo, nivel + 1);
      }
    };
    explodir(productId, quantidadeSaida, 1);

    const produto = produtoInfo(productId);
    const ordenados = Array.from(consumos.values()).sort(
      (a, b) =>
        a.nivel - b.nivel ||
        produtoInfo(a.componentId).codigo.localeCompare(
          produtoInfo(b.componentId).codigo,
          'pt-BR',
          { numeric: true },
        ),
    );

    for (const consumo of ordenados) {
      const componente = produtoInfo(consumo.componentId);
      const insumo = !fichaPorProduto.has(consumo.componentId);
      const custo = input.custos.get(consumo.componentId) ?? null;
      componentesDistintos.add(consumo.componentId);
      let custoEstimado: string | null = null;
      if (insumo) {
        if (custo === null) {
          insumosSemCusto.add(consumo.componentId);
        } else {
          custoEstimado = (consumo.quantidade * custo).toFixed(2);
          custosEstimados.push(custoEstimado);
        }
      }

      rows.push({
        productId,
        produtoCodigo: produto.codigo,
        produto: produto.descricao,
        produtoUnidade: produto.unidade,
        quantidadeSaida: quantidadeSaida.toFixed(4),
        nivel: consumo.nivel,
        componentId: consumo.componentId,
        componenteCodigo: componente.codigo,
        componente: componente.descricao,
        componenteUnidade: componente.unidade,
        tipo: insumo ? 'Insumo' : 'Intermediário',
        quantidadePorUnidade:
          quantidadeSaida > 0 ? (consumo.quantidade / quantidadeSaida).toFixed(6) : null,
        consumo: consumo.quantidade.toFixed(4),
        custoMedio: insumo && custo !== null ? custo.toFixed(4) : null,
        custoEstimado,
      });
    }
  }

  return {
    totals: {
      produtos: saidaPorProduto.size - semFicha,
      semFicha,
      componentes: componentesDistintos.size,
      insumosSemCusto: insumosSemCusto.size,
      unidadeDiferente: unidadeDiferente.size,
      custoEstimado: somaDecimal(custosEstimados),
    },
    rows,
  };
}
