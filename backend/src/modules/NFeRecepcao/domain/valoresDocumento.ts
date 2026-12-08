import { XMLParser } from 'fast-xml-parser';

import { parseCompraXml } from '@modules/Reports/domain/compraXmlParser';

import { TipoDFe } from './nfe-recepcao-enums';

/**
 * O que é cada documento recebido, para separar a caixa de entrada em abas:
 *  - MERCADORIA: NF-e / NFC-e (entrada de mercadoria — tem DANFE);
 *  - SERVICO:    NFS-e tomadas (Portal Nacional ou municipal — tem DANFSe quando nacional);
 *  - TRANSPORTE: CT-e / CT-e OS (frete contratado);
 *  - OUTROS:     MDF-e, NFCom, DC-e.
 */
export type CategoriaDfe = 'MERCADORIA' | 'SERVICO' | 'TRANSPORTE' | 'OUTROS';

export const CATEGORIA_POR_TIPO: Record<TipoDFe, CategoriaDfe> = {
  [TipoDFe.NFE_55]: 'MERCADORIA',
  [TipoDFe.NFCE_65]: 'MERCADORIA',
  [TipoDFe.NFSE_MUNICIPAL]: 'SERVICO',
  [TipoDFe.NFSE_NACIONAL]: 'SERVICO',
  [TipoDFe.CTE_57]: 'TRANSPORTE',
  [TipoDFe.CTE_67_OS]: 'TRANSPORTE',
  [TipoDFe.MDFE_58]: 'OUTROS',
  [TipoDFe.NFCOM]: 'OUTROS',
  [TipoDFe.DCE]: 'OUTROS',
};

export const CATEGORIAS_DFE: CategoriaDfe[] = ['MERCADORIA', 'SERVICO', 'TRANSPORTE', 'OUTROS'];

export function tiposDaCategoria(categoria: CategoriaDfe): TipoDFe[] {
  return (Object.keys(CATEGORIA_POR_TIPO) as TipoDFe[]).filter(
    (tipo) => CATEGORIA_POR_TIPO[tipo] === categoria,
  );
}

/**
 * Valores da nota tirados do XML completo, para as colunas da caixa de entrada. Cada
 * categoria preenche só os seus campos; o resto fica nulo. Strings decimais com ponto
 * ("1234.56"), como o Postgres devolve `numeric`.
 */
export interface ValoresDocumento {
  // --- Mercadoria (NF-e: total/ICMSTot) ---
  valorProdutos: string | null;
  valorFrete: string | null;
  valorSeguro: string | null;
  valorDesconto: string | null;
  valorOutros: string | null;
  valorIpi: string | null;
  valorIcms: string | null;
  valorIcmsSt: string | null;
  cfops: string | null;
  /** tpNF da NF-e: '1' = saída do fornecedor (compra); '0' = entrada emitida por ele. */
  tipoNota: string | null;
  // --- Serviço (NFS-e nacional) ---
  valorServicos: string | null;
  valorIss: string | null;
  /** ISS retido pelo tomador ou intermediário (tpRetISSQN 2 ou 3). */
  issRetido: boolean | null;
  valorIrrf: string | null;
  valorPisRetido: string | null;
  valorCofinsRetido: string | null;
  valorCsllRetido: string | null;
  valorInssRetido: string | null;
  /** Soma das retenções federais + ISS retido. */
  valorRetencoes: string | null;
  valorLiquido: string | null;
  descricaoServico: string | null;
  codigoServico: string | null;
  municipioServico: string | null;
  // --- Transporte (CT-e: vPrest / imp) ---
  valorPrestacao: string | null;
  valorReceber: string | null;
  cfop: string | null;
}

const VAZIO: ValoresDocumento = {
  valorProdutos: null,
  valorFrete: null,
  valorSeguro: null,
  valorDesconto: null,
  valorOutros: null,
  valorIpi: null,
  valorIcms: null,
  valorIcmsSt: null,
  cfops: null,
  tipoNota: null,
  valorServicos: null,
  valorIss: null,
  issRetido: null,
  valorIrrf: null,
  valorPisRetido: null,
  valorCofinsRetido: null,
  valorCsllRetido: null,
  valorInssRetido: null,
  valorRetencoes: null,
  valorLiquido: null,
  descricaoServico: null,
  codigoServico: null,
  municipioServico: null,
  valorPrestacao: null,
  valorReceber: null,
  cfop: null,
};

export function valoresVazios(): ValoresDocumento {
  return { ...VAZIO };
}

const parser = new XMLParser({
  ignoreAttributes: true,
  removeNSPrefix: true,
  parseTagValue: false,
});

/**
 * Lê os valores do XML completo. Sem XML (só o resumo da SEFAZ) ou XML ilegível devolve
 * tudo nulo — a tela mostra "—" e o total do cabeçalho continua valendo.
 */
export function valoresDoDocumento(
  tipo: TipoDFe,
  xml: string | null | undefined,
): ValoresDocumento {
  if (!xml) return valoresVazios();
  try {
    switch (CATEGORIA_POR_TIPO[tipo]) {
      case 'MERCADORIA':
        return valoresNfe(xml);
      case 'SERVICO':
        return valoresNfse(xml);
      case 'TRANSPORTE':
        return valoresCte(xml);
      default:
        return valoresVazios();
    }
  } catch {
    return valoresVazios();
  }
}

function valoresNfe(xml: string): ValoresDocumento {
  const { totais, cfops, tipoNota } = parseCompraXml(xml);
  return {
    ...valoresVazios(),
    valorProdutos: totais.valorProdutos,
    valorFrete: totais.valorFrete,
    valorSeguro: totais.valorSeguro,
    valorDesconto: totais.valorDesconto,
    valorOutros: totais.valorOutros,
    valorIpi: totais.valorIpi,
    valorIcms: totais.valorIcms,
    valorIcmsSt: totais.valorIcmsSt,
    cfops: cfops.length > 0 ? cfops.join(', ') : null,
    tipoNota,
  };
}

/**
 * NFS-e do padrão nacional. Caminhos iguais aos do parser do Hub Contábil (fiscal-core
 * parseNfseXml): ISS apurado em <infNFSe><valores>; retenção do ISS em
 * <infDPS><valores><trib><tribMun><tpRetISSQN>; federais em <tribFed>. PIS/COFINS só
 * contam como retidos com <tpRetPisCofins>1</tpRetPisCofins> (senão são o devido pelo
 * prestador).
 */
function valoresNfse(xml: string): ValoresDocumento {
  const raiz = parser.parse(xml) as Record<string, unknown>;
  const inf = rec(achar(raiz, 'infNFSe'));
  if (!inf) return valoresVazios();
  const infDps = rec(achar(inf, 'infDPS')) ?? {};
  const valoresNota = rec(inf.valores) ?? {};
  const valoresDps = rec(infDps.valores) ?? {};
  const trib = rec(valoresDps.trib) ?? {};
  const tribMun = rec(trib.tribMun) ?? {};
  const tribFed = rec(trib.tribFed);
  const cServ = rec(rec(infDps.serv)?.cServ) ?? {};

  const iss = rec(achar(inf, 'ISSQNcalc')) ?? valoresNota;
  const tpRet = txt(tribMun.tpRetISSQN);
  const issRetido = tpRet ? tpRet === '2' || tpRet === '3' : null;

  let pis: string | null = null;
  let cofins: string | null = null;
  if (tribFed) {
    const piscofins = rec(tribFed.piscofins);
    const retPis = dinheiroOuNulo(tribFed.vRetPIS);
    const retCofins = dinheiroOuNulo(tribFed.vRetCOFINS);
    if (retPis !== null || retCofins !== null) {
      pis = retPis;
      cofins = retCofins;
    } else if (piscofins) {
      const retido = txt(piscofins.tpRetPisCofins) === '1';
      pis = retido ? dinheiro(piscofins.vPis) : '0.00';
      cofins = retido ? dinheiro(piscofins.vCofins) : '0.00';
    }
  }
  const irrf = tribFed ? dinheiroOuNulo(tribFed.vRetIRRF) : null;
  const csll = tribFed ? dinheiroOuNulo(tribFed.vRetCSLL) : null;
  const inss = tribFed ? dinheiroOuNulo(tribFed.vRetCP) : null;
  const valorIss = dinheiroOuNulo(iss.vISSQN);

  const servicos =
    dinheiroOuNulo(rec(valoresDps.vServPrest)?.vServ) ?? dinheiroOuNulo(achar(inf, 'vServ'));
  const retencoesFederais = [irrf, pis, cofins, csll, inss];
  const totalRetido =
    dinheiroOuNulo(valoresNota.vTotalRet) ??
    soma([...retencoesFederais, issRetido ? valorIss : null]);

  return {
    ...valoresVazios(),
    valorServicos: servicos,
    valorIss,
    issRetido,
    valorIrrf: irrf,
    valorPisRetido: pis,
    valorCofinsRetido: cofins,
    valorCsllRetido: csll,
    valorInssRetido: inss,
    valorRetencoes: totalRetido,
    valorLiquido: dinheiroOuNulo(valoresNota.vLiq) ?? servicos,
    descricaoServico: txt(cServ.xDescServ),
    codigoServico: txt(cServ.cTribNac),
    municipioServico: txt(inf.xLocIncid) ?? txt(inf.xLocPrestacao) ?? txt(inf.xLocEmi),
  };
}

/** CT-e: valor da prestação (vTPrest), a receber (vRec) e o ICMS do frete. */
function valoresCte(xml: string): ValoresDocumento {
  const raiz = parser.parse(xml) as Record<string, unknown>;
  const inf = rec(achar(raiz, 'infCte'));
  if (!inf) return valoresVazios();
  const vPrest = rec(inf.vPrest) ?? {};
  const icms = primeiroFilho(rec(inf.imp)?.ICMS);
  return {
    ...valoresVazios(),
    valorPrestacao: dinheiroOuNulo(vPrest.vTPrest),
    valorReceber: dinheiroOuNulo(vPrest.vRec),
    valorIcms: dinheiroOuNulo(icms?.vICMS ?? icms?.vICMSOutraUF),
    cfop: txt(rec(inf.ide)?.CFOP),
  };
}

// ---------------------------------------------------------------------------

function rec(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function txt(value: unknown): string | null {
  if (value === null || value === undefined || typeof value === 'object') return null;
  const t = String(value).trim();
  return t || null;
}

function dinheiroOuNulo(value: unknown): string | null {
  const t = txt(value);
  if (t === null) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n.toFixed(2) : null;
}

function dinheiro(value: unknown): string {
  return dinheiroOuNulo(value) ?? '0.00';
}

function soma(valores: Array<string | null>): string | null {
  const presentes = valores.filter((v): v is string => v !== null);
  if (presentes.length === 0) return null;
  const centavos = presentes.reduce((acc, v) => acc + Math.round(Number(v) * 100), 0);
  return (centavos / 100).toFixed(2);
}

function primeiroFilho(value: unknown): Record<string, unknown> | null {
  const r = rec(value);
  if (!r) return null;
  for (const filho of Object.values(r)) {
    const f = rec(filho);
    if (f) return f;
  }
  return null;
}

function achar(obj: unknown, chave: string): unknown {
  if (!obj || typeof obj !== 'object') return null;
  const r = obj as Record<string, unknown>;
  if (chave in r) return r[chave];
  for (const valor of Object.values(r)) {
    const achado = achar(valor, chave);
    if (achado !== null && achado !== undefined) return achado;
  }
  return null;
}
