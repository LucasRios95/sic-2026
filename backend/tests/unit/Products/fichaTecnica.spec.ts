import { describe, expect, it } from 'vitest';

import { encontrarCiclo } from '@modules/Products/domain/fichaTecnica';

describe('encontrarCiclo (ficha técnica)', () => {
  const arestas = [
    { productId: 'VINHO', componentId: 'GARRAFA' },
    { productId: 'VINHO', componentId: 'BASE' },
    { productId: 'BASE', componentId: 'UVA' },
  ];

  it('aceita ficha sem ciclo', () => {
    expect(encontrarCiclo('KIT', ['VINHO', 'CAIXA'], arestas)).toBeNull();
  });

  it('recusa ciclo direto', () => {
    expect(encontrarCiclo('GARRAFA', ['VINHO'], arestas)).toEqual(['GARRAFA', 'VINHO', 'GARRAFA']);
  });

  it('recusa ciclo indireto', () => {
    expect(encontrarCiclo('UVA', ['VINHO'], arestas)).toEqual(['UVA', 'VINHO', 'BASE', 'UVA']);
  });

  it('a ficha nova substitui a antiga do mesmo produto', () => {
    // BASE deixa de levar UVA e passa a levar AGUA: UVA → VINHO não fecha ciclo.
    expect(encontrarCiclo('BASE', ['AGUA'], arestas)).toBeNull();
    expect(encontrarCiclo('UVA', ['VINHO'], [...arestas.slice(0, 2)])).toBeNull();
  });
});
