import { XMLParser } from 'fast-xml-parser';

/**
 * Leitura do XML completo (procNFe) de uma NF-e recebida, para os relatórios de compras.
 *
 * As notas de entrada não têm tabela de itens: o que existe é o XML guardado em
 * `received_documents.xml_completo`. Este parser tira dele só o que os relatórios usam
 * (totais da nota e, por item, quantidade, valores e tributos destacados).
 *
 * Valores voltam como string decimal com ponto ("1234.56"), o mesmo formato que o
 * Postgres devolve para `numeric`, para o CSV e a tela tratarem tudo igual.
 */

export interface CompraTotais {
  baseIcms: string;
  valorIcms: string;
  baseIcmsSt: string;
  valorIcmsSt: string;
  valorIpi: string;
  valorPis: string;
  valorCofins: string;
  valorIbs: string;
  valorCbs: string;
  valorProdutos: string;
  valorFrete: string;
  valorSeguro: string;
  valorDesconto: string;
  valorOutros: string;
  valorTotal: string;
}

export interface CompraItem {
  codigo: string;
  descricao: string;
  /** GTIN da unidade comercial (cEAN); nulo quando o fornecedor manda "SEM GTIN". */
  ean: string | null;
  /** GTIN da unidade tributável (cEANTrib) — às vezes é o DUN-14 da caixa. */
  eanTrib: string | null;
  ncm: string | null;
  cfop: string | null;
  unidade: string;
  quantidade: string;
  valorProdutos: string;
  valorDesconto: string;
  valorFrete: string;
  valorSeguro: string;
  valorOutros: string;
  valorIcms: string;
  valorIcmsSt: string;
  valorIpi: string;
}

export interface CompraXml {
  /** tpNF: '0' entrada, '1' saída (do ponto de vista do emitente). */
  tipoNota: string | null;
  cfops: string[];
  totais: CompraTotais;
  itens: CompraItem[];
}

const xmlParser = new XMLParser({
  ignoreAttributes: true,
  removeNSPrefix: true,
  // Mantém tudo como texto: código de produto "056800" não pode virar 56800.
  parseTagValue: false,
  isArray: (name) => name === 'det',
});

export function parseCompraXml(xml: string): CompraXml {
  const parsed = xmlParser.parse(xml) as Record<string, unknown>;
  const infNFe = asRecord(findRecursive(parsed, 'infNFe'));
  if (!infNFe) throw new Error('XML sem infNFe');

  const ide = asRecord(infNFe.ide) ?? {};
  const total = asRecord(infNFe.total) ?? {};
  const icmsTot = asRecord(total.ICMSTot) ?? {};
  const ibsCbsTot = asRecord(total.IBSCBSTot) ?? {};
  const gIbs = asRecord(ibsCbsTot.gIBS) ?? {};
  const gCbs = asRecord(ibsCbsTot.gCBS) ?? {};

  const dets = Array.isArray(infNFe.det) ? infNFe.det : [];
  const itens = dets.map((det) => parseItem(asRecord(det) ?? {}));

  const cfops = Array.from(
    new Set(itens.map((item) => item.cfop).filter((cfop): cfop is string => !!cfop)),
  ).sort();

  return {
    tipoNota: text(ide.tpNF),
    cfops,
    totais: {
      baseIcms: money(icmsTot.vBC),
      valorIcms: money(icmsTot.vICMS),
      baseIcmsSt: money(icmsTot.vBCST),
      valorIcmsSt: money(icmsTot.vST),
      valorIpi: money(icmsTot.vIPI),
      valorPis: money(icmsTot.vPIS),
      valorCofins: money(icmsTot.vCOFINS),
      valorIbs: money(gIbs.vIBS),
      valorCbs: money(gCbs.vCBS),
      valorProdutos: money(icmsTot.vProd),
      valorFrete: money(icmsTot.vFrete),
      valorSeguro: money(icmsTot.vSeg),
      valorDesconto: money(icmsTot.vDesc),
      valorOutros: money(icmsTot.vOutro),
      valorTotal: money(icmsTot.vNF),
    },
    itens,
  };
}

function parseItem(det: Record<string, unknown>): CompraItem {
  const prod = asRecord(det.prod) ?? {};
  const imposto = asRecord(det.imposto) ?? {};

  // ICMS, IPI, PIS e COFINS vêm dentro de um subgrupo que varia com o CST
  // (ICMS00, ICMS10, ICMSSN202, IPITrib...): pega o primeiro filho que existir.
  const icms = firstChild(imposto.ICMS);
  const ipi = asRecord(asRecord(imposto.IPI)?.IPITrib) ?? {};

  return {
    codigo: text(prod.cProd) ?? '',
    descricao: text(prod.xProd) ?? '',
    ean: gtin(prod.cEAN),
    eanTrib: gtin(prod.cEANTrib),
    ncm: text(prod.NCM),
    cfop: text(prod.CFOP),
    unidade: text(prod.uCom) ?? '',
    quantidade: decimal(prod.qCom, 4),
    valorProdutos: money(prod.vProd),
    valorDesconto: money(prod.vDesc),
    valorFrete: money(prod.vFrete),
    valorSeguro: money(prod.vSeg),
    valorOutros: money(prod.vOutro),
    valorIcms: money(icms.vICMS),
    valorIcmsSt: money(icms.vICMSST),
    valorIpi: money(ipi.vIPI),
  };
}

/** Soma decimais em inteiro escalado, sem erro de ponto flutuante. */
export function somaDecimal(values: Array<string | null | undefined>, casas = 2): string {
  const escala = 10 ** casas;
  const totalEscalado = values.reduce(
    (acc, value) => acc + Math.round(Number(value ?? 0) * escala),
    0,
  );
  return (totalEscalado / escala).toFixed(casas);
}

/** cEAN/cEANTrib: só dígitos; "SEM GTIN", vazio ou zeros viram nulo. */
function gtin(value: unknown): string | null {
  const digits = (text(value) ?? '').replace(/\D/g, '');
  return digits && !/^0+$/.test(digits) ? digits : null;
}

function money(value: unknown): string {
  return decimal(value, 2);
}

function decimal(value: unknown, casas: number): string {
  const number = Number(text(value) ?? 0);
  return (Number.isFinite(number) ? number : 0).toFixed(casas);
}

function text(value: unknown): string | null {
  if (value === null || value === undefined || typeof value === 'object') return null;
  const result = String(value).trim();
  return result || null;
}

function firstChild(value: unknown): Record<string, unknown> {
  const record = asRecord(value);
  if (!record) return {};
  for (const child of Object.values(record)) {
    const asObj = asRecord(child);
    if (asObj) return asObj;
  }
  return {};
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function findRecursive(obj: unknown, key: string): unknown {
  if (!obj || typeof obj !== 'object') return null;
  const record = obj as Record<string, unknown>;
  if (key in record) return record[key];
  for (const value of Object.values(record)) {
    const found = findRecursive(value, key);
    if (found !== null) return found;
  }
  return null;
}
