import { numXml, soDigitos, UF_POR_PREFIXO_IBGE } from './normalizacao';
import { MUNICIPIOS_IBGE } from './municipiosIbge';

/** Campo sem informação no XML: a NT 008 (nota 12) manda imprimir um traço. */
export const TRACO = '-';

/** Texto aparado ou o traço. */
export const ou = (v: string | null | undefined): string => (v && v.trim() ? v.trim() : TRACO);

/** Corta com reticências quando passa do limite de caracteres do campo. */
export function cortar(texto: string, max: number): string {
  return texto.length > max ? `${texto.slice(0, max - 3)}...` : texto;
}

/** CNPJ `nn.nnn.nnn/nnnn-nn`, CPF `nnn.nnn.nnn-nn`; o resto (NIF) como veio. */
export function documento(v: string | null | undefined): string {
  const d = soDigitos(v);
  if (d.length === 14) return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
  if (d.length === 11) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
  return ou(v);
}

export function cep(v: string | null | undefined): string {
  const d = soDigitos(v);
  return d.length === 8 ? `${d.slice(0, 2)}.${d.slice(2, 5)}-${d.slice(5)}` : ou(v);
}

/** `(DD) nnnn-nnnn` ou `(DD) nnnnn-nnnn`; outros formatos como vieram. */
export function telefone(v: string | null | undefined): string {
  const d = soDigitos(v);
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  return ou(v);
}

/** Data/hora do XML (`2026-03-10T10:00:00-03:00`) como foi emitida, sem converter o fuso. */
export function dataHora(v: string | null | undefined): string {
  const m = (v ?? '').match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (!m) return ou(v);
  const data = `${m[3]}/${m[2]}/${m[1]}`;
  return m[4] ? `${data} ${m[4]}:${m[5]}:${m[6] ?? '00'}` : data;
}

export function data(v: string | null | undefined): string {
  const m = (v ?? '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : ou(v);
}

function milhar(valor: number, casas: number): string {
  const [inteiro, decimal] = Math.abs(valor).toFixed(casas).split('.');
  const sinal = valor < 0 && Number(Math.abs(valor).toFixed(casas)) !== 0 ? '-' : '';
  return `${sinal}${inteiro.replace(/\B(?=(\d{3})+(?!\d))/g, '.')}${decimal ? `,${decimal}` : ''}`;
}

/** `R$ 1.234,56` a partir do texto do XML; traço quando a tag não veio. */
export function moeda(v: string | number | null | undefined): string {
  const n = typeof v === 'number' ? v : numXml(v ?? null);
  return n === null ? TRACO : `R$ ${milhar(n, 2)}`;
}

/** `2,00%`. */
export function percentual(v: string | number | null | undefined): string {
  const n = typeof v === 'number' ? v : numXml(v ?? null);
  return n === null ? TRACO : `${milhar(n, 2)}%`;
}

/** Quantidade/valor unitário da NF-e com as casas que o XML trouxe (até 4 para valor, 4 para quantidade). */
export function decimal(v: string | null | undefined, casas: number): string {
  const n = numXml(v ?? null);
  return n === null ? TRACO : milhar(n, casas);
}

export function juntar(partes: (string | null | undefined)[], separador = ' / '): string {
  const validas = partes.map((p) => (p ?? '').trim()).filter((p) => p && p !== TRACO);
  return validas.length ? validas.join(separador) : TRACO;
}

let municipios: Map<string, string> | null = null;

/** Nome do município pelo código IBGE (tabela embarcada; o XML só traz o código). */
export function nomeMunicipio(codigo: string | null | undefined): string | null {
  const c = soDigitos(codigo);
  if (c.length !== 7) return null;
  if (!municipios) {
    municipios = new Map(MUNICIPIOS_IBGE.split('|').map((m) => [m.slice(0, 7), m.slice(7)]));
  }
  return municipios.get(c) ?? null;
}

export function ufDoMunicipio(codigo: string | null | undefined): string | null {
  const c = soDigitos(codigo);
  return c.length === 7 ? (UF_POR_PREFIXO_IBGE[c.slice(0, 2)] ?? null) : null;
}

/** `Município / UF` pelo código IBGE; o próprio código quando a tabela não o conhece. */
export function municipioUf(codigo: string | null | undefined): string {
  const nome = nomeMunicipio(codigo);
  return nome ? juntar([nome, ufDoMunicipio(codigo)]) : ou(codigo);
}

/** Descrição de um código de tabela do leiaute; código desconhecido aparece como veio. */
export function descricao(tabela: Record<string, string>, codigo: string | null | undefined): string {
  if (!codigo) return TRACO;
  return tabela[codigo.trim()] ?? `Código ${codigo.trim()}`;
}
