/**
 * Utilitários de normalização — port da seção "1) UTILITÁRIOS" do nfse_core.py.
 * Onde o Python e o JavaScript divergem (float, round, upper), a função
 * reproduz o comportamento do Python: é ele o oráculo da paridade.
 */

/** Prefixo (2 primeiros dígitos) do código IBGE do município -> UF. */
export const UF_POR_PREFIXO_IBGE: Record<string, string> = {
  '11': 'RO', '12': 'AC', '13': 'AM', '14': 'RR', '15': 'PA', '16': 'AP', '17': 'TO',
  '21': 'MA', '22': 'PI', '23': 'CE', '24': 'RN', '25': 'PB', '26': 'PE', '27': 'AL',
  '28': 'SE', '29': 'BA',
  '31': 'MG', '32': 'ES', '33': 'RJ', '35': 'SP',
  '41': 'PR', '42': 'SC', '43': 'RS',
  '50': 'MS', '51': 'MT', '52': 'GO', '53': 'DF',
};

/** Tolerância (R$) para considerar dois valores iguais. */
export const TOLERANCIA_VALOR = 0.01;

export function soDigitos(s: string | null | undefined): string {
  return (s ?? '').replace(/\D/g, '');
}

/** Formata CNPJ (14, inclusive alfanumérico) ou CPF (11). Devolve o original se não reconhecer. */
export function formataCnpj(cnpj: string | null | undefined): string {
  const c = (cnpj ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '');
  if (c.length === 14) return `${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5, 8)}/${c.slice(8, 12)}-${c.slice(12, 14)}`;
  if (c.length === 11) return `${c.slice(0, 3)}.${c.slice(3, 6)}.${c.slice(6, 9)}-${c.slice(9, 11)}`;
  return cnpj ?? '';
}

/**
 * Número da NFS-e para comparação: só dígitos, sem zeros à esquerda.
 * CORREÇÃO (v2) do legado: XML devolvia '00000123' e PDF '123' — nunca casavam.
 */
export function normalizaNumeroNota(valor: string | null | undefined): string | null {
  const d = soDigitos(valor);
  if (!d) return null;
  return BigInt(d).toString();
}

export function stripAcentos(s: string | null | undefined): string {
  return (s ?? '').normalize('NFD').replace(/\p{Mn}/gu, '');
}

/** 'São José dos Campos' -> 'saojosedoscampos' (texto de PDF sem espaços/acentos). */
export function normalizaComparacao(s: string | null | undefined): string {
  return stripAcentos(s).toLowerCase().replace(/[^a-z0-9]/g, '');
}

const FLOAT_PY = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

/** `float(s)` do Python: aceita espaços nas pontas; qualquer outra coisa -> null. */
export function floatPy(s: string): number | null {
  const t = s.trim();
  return FLOAT_PY.test(t) ? Number(t) : null;
}

/** Texto de tag XML (ponto decimal) -> número. */
export function numXml(s: string | number | null | undefined): number | null {
  if (s === null || s === undefined) return null;
  if (typeof s === 'number') return s;
  return floatPy(String(s));
}

/** Texto monetário brasileiro ('R$ 1.234,56') -> número. */
export function numPtbr(s: string | number | null | undefined): number | null {
  if (s === null || s === undefined) return null;
  if (typeof s === 'number') return s;
  let t = s.trim();
  if (t === '-' || t === '' || t === '—' || t === '--') return null;
  t = t.replaceAll('R$', '').replaceAll('%', '').trim();
  t = t.replaceAll('.', '').replaceAll(',', '.');
  return floatPy(t);
}

/**
 * Alíquota em texto ('2,00 %', '2.00%', '2,9%') -> número.
 * CORREÇÃO (v2) do legado: '3.00%' passava por num_ptbr e virava 300.
 */
export function numPercentual(s: string | number | null | undefined): number | null {
  if (s === null || s === undefined) return null;
  if (typeof s === 'number') return s;
  const t = s.replaceAll('%', '').trim();
  if (t.includes(',')) return numPtbr(t);
  return floatPy(t);
}

/**
 * `round(x, 2)` do Python: arredonda pelo valor binário exato e, no empate
 * exato, para o par. `toFixed` também usa o valor exato, mas desempata para
 * longe do zero — só o empate exato (x·100 com fração ,5 representável) difere.
 */
export function arredondar2(x: number): number {
  const y = x * 100;
  if (Number.isFinite(y) && Math.abs(y - Math.trunc(y)) === 0.5 && Number.isInteger(x * 8)) {
    const piso = Math.floor(y);
    return (piso % 2 === 0 ? piso : piso + 1) / 100;
  }
  return Number(x.toFixed(2));
}

/** 1234.5 -> 'R$ 1.234,50'. '-' quando não há valor. */
export function formataMoeda(valor: number | null | undefined): string {
  if (valor === null || valor === undefined) return '-';
  const [inteiro, decimal] = Math.abs(arredondar2(valor)).toFixed(2).split('.');
  const milhar = inteiro.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `R$ ${valor < 0 && arredondar2(valor) !== 0 ? '-' : ''}${milhar},${decimal}`;
}

function dataValida(ano: number, mes: number, dia: number): string | null {
  if (mes < 1 || mes > 12 || dia < 1 || ano < 1) return null;
  const d = new Date(Date.UTC(ano, mes - 1, dia));
  if (d.getUTCFullYear() !== ano || d.getUTCMonth() !== mes - 1 || d.getUTCDate() !== dia) return null;
  return `${String(ano).padStart(4, '0')}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
}

/**
 * Qualquer data reconhecível -> 'AAAA-MM-DD'. Aceita ISO (com hora/fuso),
 * dd/mm/aaaa e mm/aaaa (primeiro dia do mês).
 * CORREÇÃO (v2) do legado: XML entregava ISO e PDF dd/mm/aaaa na mesma planilha.
 */
export function paraData(valor: string | null | undefined): string | null {
  if (valor === null || valor === undefined || valor === '') return null;
  const texto = String(valor).trim();
  let m = texto.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return dataValida(Number(m[1]), Number(m[2]), Number(m[3]));
  m = texto.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (m) return dataValida(Number(m[3]), Number(m[2]), Number(m[1]));
  m = texto.match(/^(\d{1,2})\/(\d{4})$/);
  if (m) return dataValida(Number(m[2]), Number(m[1]), 1);
  return null;
}

/** 'dd/mm/aaaa' ou ''. */
export function formataData(valor: string | null | undefined): string {
  const d = paraData(valor);
  return d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '';
}

/** Competência sempre como 'mm/aaaa'. */
export function competenciaMmAaaa(valor: string | null | undefined): string {
  const d = paraData(valor);
  return d ? `${d.slice(5, 7)}/${d.slice(0, 4)}` : '';
}

/** UF a partir do código IBGE do município. */
export function ufPorIbge(codigo: string | null | undefined): string | null {
  const c = soDigitos(codigo);
  return c.length >= 2 ? (UF_POR_PREFIXO_IBGE[c.slice(0, 2)] ?? null) : null;
}

/** Nome do arquivo sem a pasta (o `rotulo_arquivo` do legado). */
export function rotuloArquivo(caminho: string | null | undefined): string {
  const c = caminho ?? '';
  const i = Math.max(c.lastIndexOf('/'), c.lastIndexOf('\\'));
  return i >= 0 ? c.slice(i + 1) : c;
}

/** `str.split()` do Python (sem argumento). */
export function palavras(s: string): string[] {
  const t = s.trim();
  return t ? t.split(/\s+/) : [];
}
