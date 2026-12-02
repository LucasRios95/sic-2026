import { XMLParser } from 'fast-xml-parser';

/**
 * Leitura da NFS-e do padrão nacional (leiaute ADN/SEFIN, `<NFSe><infNFSe>…<DPS><infDPS>`).
 * Extrai só o que a recepção grava: chave (50 dígitos), número, prestador, tomador, data
 * e valor. Caminhos conferidos com o parser do Hub Contábil, que já lê essas notas em produção.
 */
export interface NfseNacional {
  /** 50 dígitos (Id do infNFSe sem o prefixo "NFS"). */
  chaveAcesso: string;
  numero: string | null;
  serie: string | null;
  prestadorDocumento: string;
  prestadorNome: string;
  prestadorUf: string | null;
  tomadorDocumento: string | null;
  dhEmissao: Date;
  valorServico: string;
}

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  removeNSPrefix: true,
  parseTagValue: false,
});

/** Diz se o XML é uma NFS-e nacional (e não um evento, que o ADN também distribui). */
export function ehNfseNacional(xml: string): boolean {
  return /<(\w+:)?infNFSe[\s>]/.test(xml);
}

export function parseNfseNacional(xml: string, chaveDoLote?: string | null): NfseNacional {
  const parsed = xmlParser.parse(xml) as Record<string, unknown>;
  const inf = asRecord(findRecursive(parsed, 'infNFSe'));
  if (!inf) throw new Error('XML sem <infNFSe>: não é uma NFS-e nacional');

  const chaveAcesso = onlyDigits(inf['@Id']) || onlyDigits(chaveDoLote);
  if (!/^\d{50}$/.test(chaveAcesso)) {
    throw new Error('NFS-e sem chave de acesso de 50 dígitos');
  }

  const infDPS = asRecord(findRecursive(inf, 'infDPS')) ?? {};
  const emit = asRecord(inf.emit) ?? {};
  const prest = asRecord(infDPS.prest) ?? {};
  const toma = asRecord(infDPS.toma);

  const emitDocumento = onlyDigits(emit.CNPJ ?? emit.CPF);
  const prestadorDocumento = onlyDigits(prest.CNPJ ?? prest.CPF) || emitDocumento;
  if (!prestadorDocumento) throw new Error('NFS-e sem CNPJ/CPF do prestador');
  // Com tpEmit 1 a DPS só traz o documento do prestador; nome e endereço ficam em <emit>,
  // que só vale para o prestador quando é o mesmo documento.
  const emitEhPrestador = emitDocumento === prestadorDocumento;
  const prestadorNome =
    text(prest.xNome) ??
    (emitEhPrestador ? text(emit.xNome) : null) ??
    `Prestador ${prestadorDocumento}`;
  const prestadorUf = emitEhPrestador ? text(asRecord(emit.enderNac)?.UF) : null;

  const valoresDps = asRecord(infDPS.valores) ?? {};
  const vServ = text(asRecord(valoresDps.vServPrest)?.vServ);
  const vLiq = text(asRecord(inf.valores)?.vLiq);

  return {
    chaveAcesso,
    numero: text(inf.nNFSe),
    serie: text(infDPS.serie),
    prestadorDocumento,
    prestadorNome: prestadorNome.slice(0, 200),
    prestadorUf: prestadorUf && /^[A-Z]{2}$/.test(prestadorUf) ? prestadorUf : null,
    tomadorDocumento: toma ? onlyDigits(toma.CNPJ ?? toma.CPF) || null : null,
    dhEmissao: firstDate(infDPS.dhEmi, inf.dhProc, infDPS.dCompet),
    valorServico: vServ ?? vLiq ?? '0.00',
  };
}

function firstDate(...values: unknown[]): Date {
  for (const value of values) {
    const raw = text(value);
    if (!raw) continue;
    const date = new Date(raw);
    if (!Number.isNaN(date.getTime())) return date;
  }
  return new Date();
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function text(value: unknown): string | null {
  if (value === null || value === undefined || typeof value === 'object') return null;
  const t = String(value).trim();
  return t || null;
}

function onlyDigits(value: unknown): string {
  return value === null || value === undefined ? '' : String(value).replace(/\D/g, '');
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
