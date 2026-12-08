import { XMLParser, XMLValidator } from 'fast-xml-parser';

/**
 * Árvore mínima com a semântica do `xml.etree.ElementTree` que o legado usa:
 * `find` com caminhos `./a/b` (filhos) e `.//a/b` (descendentes), primeiro em
 * ordem de documento; `text` = texto antes do primeiro filho. Namespaces são
 * removidos (o `_sem_namespace` do legado).
 */
export interface Elemento {
  tag: string;
  atributos: Record<string, string>;
  texto: string | null;
  filhos: Elemento[];
}

type NoFxp = Record<string, unknown> & { ':@'?: Record<string, string> };

const parser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: false,
  attributeNamePrefix: '',
  removeNSPrefix: true,
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: false,
  processEntities: true,
});

function converter(no: NoFxp): Elemento | null {
  const tag = Object.keys(no).find((k) => k !== ':@');
  if (!tag || tag === '#text' || tag.startsWith('?') || tag === '#comment') return null;
  const conteudo = (no[tag] as NoFxp[]) ?? [];
  const filhos: Elemento[] = [];
  let texto: string | null = null;
  for (const item of conteudo) {
    if ('#text' in item) {
      if (filhos.length === 0) texto = (texto ?? '') + String(item['#text']);
      continue;
    }
    const filho = converter(item);
    if (filho) filhos.push(filho);
  }
  const atributos: Record<string, string> = {};
  for (const [k, v] of Object.entries(no[':@'] ?? {})) {
    atributos[k.includes(':') ? k.split(':').pop()! : k] = String(v);
  }
  return { tag, atributos, texto, filhos };
}

export class XmlMalFormado extends Error {}

/** Converte o XML na árvore. Lança `XmlMalFormado` quando o documento é inválido. */
export function lerXml(xmlBruto: string): Elemento {
  // BOM do UTF-8 (U+FEFF) antes da declaração XML, comum em arquivos salvos no Windows
  const xml = xmlBruto.charCodeAt(0) === 0xfeff ? xmlBruto.slice(1) : xmlBruto;
  const valido = XMLValidator.validate(xml);
  if (valido !== true) {
    throw new XmlMalFormado(`${valido.err.msg} (linha ${valido.err.line}, coluna ${valido.err.col})`);
  }
  const nos = parser.parse(xml) as NoFxp[];
  for (const no of nos) {
    const el = converter(no);
    if (el) return el;
  }
  throw new XmlMalFormado('documento sem elemento raiz');
}

function descendentes(el: Elemento, saida: Elemento[] = []): Elemento[] {
  for (const f of el.filhos) {
    saida.push(f);
    descendentes(f, saida);
  }
  return saida;
}

/** `Element.findall(caminho)` para os caminhos usados no port. */
export function encontrarTodos(el: Elemento | null | undefined, caminho: string): Elemento[] {
  if (!el) return [];
  let atuais: Elemento[];
  let resto: string;
  if (caminho.startsWith('.//')) {
    resto = caminho.slice(3);
    const [primeiro, ...outros] = resto.split('/');
    atuais = descendentes(el).filter((d) => d.tag === primeiro);
    resto = outros.join('/');
  } else {
    atuais = [el];
    resto = caminho.startsWith('./') ? caminho.slice(2) : caminho;
  }
  for (const passo of resto.split('/').filter(Boolean)) {
    if (passo === '') continue;
    if (passo.startsWith('/')) throw new Error(`caminho não suportado: ${caminho}`);
    atuais = atuais.flatMap((a) => a.filhos.filter((f) => f.tag === passo));
  }
  // `.//a//b` não é usado; `.//a/b` e `./a/b` estão cobertos acima.
  return atuais;
}

/** `Element.find(caminho)` — primeiro em ordem de documento, ou null. */
export function encontrar(el: Elemento | null | undefined, caminho: string): Elemento | null {
  if (caminho.includes('//') && !caminho.startsWith('.//')) throw new Error(`caminho não suportado: ${caminho}`);
  if (caminho.startsWith('.//') && caminho.slice(3).includes('//')) {
    // ".//DPS//serie": descendentes de descendentes.
    const [a, b] = caminho.slice(3).split('//');
    for (const x of encontrarTodos(el, `.//${a}`)) {
      const y = encontrarTodos(x, `.//${b}`);
      if (y.length) return y[0];
    }
    return null;
  }
  return encontrarTodos(el, caminho)[0] ?? null;
}

/** Texto de um filho (o `_txt` do legado): aparado, ou null se vazio/ausente. */
export function txt(el: Elemento | null | undefined, caminho: string): string | null {
  const achado = encontrar(el, caminho);
  const t = achado?.texto?.trim();
  return t ? t : null;
}

export function primeiroTxt(el: Elemento | null | undefined, ...caminhos: string[]): string | null {
  for (const c of caminhos) {
    const v = txt(el, c);
    if (v !== null) return v;
  }
  return null;
}

export function primeiroEl(el: Elemento | null | undefined, ...caminhos: string[]): Elemento | null {
  if (!el) return null;
  for (const c of caminhos) {
    const achado = encontrar(el, c);
    if (achado) return achado;
  }
  return null;
}
