/** Aresta da ficha técnica: `productId` leva `componentId`. */
export interface ArestaFicha {
  productId: string;
  componentId: string;
}

/**
 * Diz se a ficha técnica de `productId`, trocada por `novosComponentes`, cria um ciclo
 * (A leva B, B leva A — direta ou indiretamente). Um ciclo faria a explosão da ficha no
 * relatório de estoque nunca terminar, então é recusado ao salvar.
 *
 * Devolve o caminho do ciclo (ids, começando e terminando em `productId`) ou null.
 */
export function encontrarCiclo(
  productId: string,
  novosComponentes: string[],
  arestasAtuais: ArestaFicha[],
): string[] | null {
  const grafo = new Map<string, string[]>();
  for (const aresta of arestasAtuais) {
    if (aresta.productId === productId) continue; // substituídas pela ficha nova
    const lista = grafo.get(aresta.productId) ?? [];
    lista.push(aresta.componentId);
    grafo.set(aresta.productId, lista);
  }
  grafo.set(productId, [...novosComponentes]);

  const visitados = new Set<string>();
  const caminho: string[] = [productId];

  const busca = (atual: string): string[] | null => {
    for (const proximo of grafo.get(atual) ?? []) {
      if (proximo === productId) return [...caminho, proximo];
      if (visitados.has(proximo)) continue;
      visitados.add(proximo);
      caminho.push(proximo);
      const achou = busca(proximo);
      if (achou) return achou;
      caminho.pop();
    }
    return null;
  };

  return busca(productId);
}
