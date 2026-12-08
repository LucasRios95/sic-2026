import { soDigitos } from './normalizacao';
import { encontrar, encontrarTodos, lerXml, primeiroTxt, txt, XmlMalFormado, type Elemento } from './elemento';
import type { CampoAuxiliar } from './leituraDanfse';
import { cep, cortar, data, dataHora, decimal, descricao, documento, juntar, moeda, ou, telefone, TRACO } from './formatos';

/**
 * DANFE da NF-e (modelo 55, leiaute 4.00) no formato retrato do MOC. A SEFAZ
 * nunca entregou PDF: o documento auxiliar sempre foi desenhado a partir do XML.
 * Aqui só se lê e formata; o desenho fica na API.
 */

export interface ItemDanfe {
  codigo: string;
  descricao: string;
  ncm: string;
  cst: string;
  cfop: string;
  unidade: string;
  quantidade: string;
  valorUnitario: string;
  valorTotal: string;
  bcIcms: string;
  valorIcms: string;
  valorIpi: string;
  aliquotaIcms: string;
  aliquotaIpi: string;
}

export interface DadosDanfe {
  chave: string;
  /** Chave em grupos de 4 dígitos. */
  chaveFormatada: string;
  homologacao: boolean;
  /** Sem protocolo de autorização no XML (só a NF-e assinada). */
  semAutorizacao: boolean;
  marcaDagua: 'CANCELADA' | null;
  emitente: { nome: string; linhas: string[] };
  /** "0 - ENTRADA" / "1 - SAÍDA". */
  tipo: string;
  numero: string;
  serie: string;
  naturezaOperacao: string;
  protocolo: string;
  identificacaoEmitente: CampoAuxiliar[];
  destinatario: CampoAuxiliar[][];
  faturas: string[];
  impostos: CampoAuxiliar[][];
  transporte: CampoAuxiliar[][];
  itens: ItemDanfe[];
  issqn: CampoAuxiliar[] | null;
  informacoesComplementares: string;
  reservadoFisco: string;
  canhoto: string;
}

export interface OpcoesDanfe {
  cancelada?: boolean;
}

export type LeituraDanfe = { ok: true; dados: DadosDanfe } | { ok: false; erro: string };

const MOD_FRETE: Record<string, string> = {
  '0': '0 - Por conta do Remetente (CIF)',
  '1': '1 - Por conta do Destinatário (FOB)',
  '2': '2 - Por conta de Terceiros',
  '3': '3 - Próprio por conta do Remetente',
  '4': '4 - Próprio por conta do Destinatário',
  '9': '9 - Sem Ocorrência de Transporte',
};

const campo = (rotulo: string, valor: string, span = 1): CampoAuxiliar => (span === 1 ? { rotulo, valor } : { rotulo, valor, span });

/** `000.000.123`, como o número impresso no DANFE. */
function numeroNota(v: string | null): string {
  const d = soDigitos(v);
  return d ? d.padStart(9, '0').replace(/(\d{3})(\d{3})(\d{3})$/, '$1.$2.$3') : TRACO;
}

function hora(v: string | null): string {
  const m = (v ?? '').match(/T(\d{2}:\d{2}:\d{2})/);
  return m ? m[1] : TRACO;
}

function lerItem(det: Elemento): ItemDanfe {
  const prod = encontrar(det, './prod');
  const imposto = encontrar(det, './imposto');
  // O grupo do ICMS tem um filho por situação (ICMS00, ICMSSN102...): o primeiro é o da nota.
  const icms = encontrar(imposto, './ICMS')?.filhos[0] ?? null;
  const ipi = encontrar(imposto, './IPI/IPITrib');
  const origem = txt(icms, './orig') ?? '';
  const infAdProd = txt(det, './infAdProd');
  return {
    codigo: ou(txt(prod, './cProd')),
    descricao: ou(infAdProd ? `${txt(prod, './xProd') ?? ''}\n${infAdProd}` : txt(prod, './xProd')),
    ncm: ou(txt(prod, './NCM')),
    cst: ou(`${origem}${txt(icms, './CST') ?? txt(icms, './CSOSN') ?? ''}`),
    cfop: ou(txt(prod, './CFOP')),
    unidade: ou(txt(prod, './uCom')),
    quantidade: decimal(txt(prod, './qCom'), 4),
    valorUnitario: decimal(txt(prod, './vUnCom'), 4),
    valorTotal: decimal(txt(prod, './vProd'), 2),
    bcIcms: decimal(txt(icms, './vBC'), 2),
    valorIcms: decimal(txt(icms, './vICMS'), 2),
    valorIpi: decimal(txt(ipi, './vIPI'), 2),
    aliquotaIcms: decimal(txt(icms, './pICMS'), 2),
    aliquotaIpi: decimal(txt(ipi, './pIPI'), 2),
  };
}

function enderecoLinhas(end: Elemento | null): string[] {
  const rua = juntar([txt(end, './xLgr'), txt(end, './nro'), txt(end, './xCpl')], ', ');
  const bairro = juntar([txt(end, './xBairro'), txt(end, './CEP') ? `CEP ${cep(txt(end, './CEP'))}` : null], ' - ');
  const cidade = juntar([txt(end, './xMun'), txt(end, './UF')], ' - ');
  const fone = txt(end, './fone') ? `Fone: ${telefone(txt(end, './fone'))}` : null;
  return [rua, bairro, cidade, fone].filter((l): l is string => Boolean(l) && l !== TRACO);
}

function informacoesComplementares(inf: Elemento): string {
  const adic = encontrar(inf, './infAdic');
  const partes = [txt(adic, './infCpl'), ...encontrarTodos(adic, './obsCont').map((o) => `${o.atributos.xCampo ?? ''}: ${txt(o, './xTexto') ?? ''}`)];
  return partes.filter(Boolean).join(' | ');
}

/** NF-e 4.00 (`nfeProc` ou `NFe`) → campos do DANFE. */
export function lerDanfe(raiz: Elemento, opcoes: OpcoesDanfe = {}): LeituraDanfe {
  const inf = encontrar(raiz, './/infNFe');
  if (!inf) return { ok: false, erro: 'XML sem <infNFe>: não é uma NF-e.' };
  const prot = encontrar(raiz, './/protNFe/infProt');
  const chave = soDigitos(txt(prot, './chNFe') ?? inf.atributos.Id ?? '');
  if (chave.length !== 44) return { ok: false, erro: 'NF-e sem chave de acesso válida (44 dígitos).' };

  const ide = encontrar(inf, './ide');
  const emit = encontrar(inf, './emit');
  const dest = encontrar(inf, './dest');
  const enderDest = encontrar(dest, './enderDest');
  const tot = encontrar(inf, './total/ICMSTot');
  const ibsTot = encontrar(inf, './total/IBSCBSTot');
  const transp = encontrar(inf, './transp');
  const transporta = encontrar(transp, './transporta');
  const veic = encontrar(transp, './veicTransp');
  const vol = encontrar(transp, './vol');
  const tpNF = txt(ide, './tpNF');
  const numero = numeroNota(txt(ide, './nNF'));
  const serie = ou(txt(ide, './serie'));
  const nomeEmitente = ou(txt(emit, './xNome'));
  const nomeDest = ou(txt(dest, './xNome'));

  const destinatario: CampoAuxiliar[][] = [
    [
      campo('Nome / Razão Social', cortar(nomeDest, 70), 4),
      campo('CNPJ / CPF', documento(primeiroTxt(dest, './CNPJ', './CPF', './idEstrangeiro'))),
      campo('Data da Emissão', data(txt(ide, './dhEmi') ?? txt(ide, './dEmi'))),
    ],
    [
      campo('Endereço', cortar(juntar([txt(enderDest, './xLgr'), txt(enderDest, './nro'), txt(enderDest, './xCpl')], ', '), 70), 2),
      campo('Bairro / Distrito', ou(txt(enderDest, './xBairro'))),
      campo('CEP', cep(txt(enderDest, './CEP'))),
      campo('Data da Saída/Entrada', data(txt(ide, './dhSaiEnt'))),
      campo('Hora da Saída/Entrada', hora(txt(ide, './dhSaiEnt'))),
    ],
    [
      campo('Município', ou(txt(enderDest, './xMun')), 2),
      campo('Fone / Fax', telefone(txt(enderDest, './fone'))),
      campo('UF', ou(txt(enderDest, './UF'))),
      campo('Inscrição Estadual', ou(txt(dest, './IE')), 2),
    ],
  ];

  const faturas = encontrarTodos(inf, './cobr/dup').map(
    (d) => `${ou(txt(d, './nDup'))}  ${data(txt(d, './dVenc'))}  ${moeda(txt(d, './vDup'))}`,
  );
  const fat = encontrar(inf, './cobr/fat');
  if (!faturas.length && fat) faturas.push(`Fatura ${ou(txt(fat, './nFat'))}  ${moeda(txt(fat, './vLiq') ?? txt(fat, './vOrig'))}`);

  const impostos: CampoAuxiliar[][] = [
    [
      campo('Base de Cálc. do ICMS', moeda(txt(tot, './vBC'))),
      campo('Valor do ICMS', moeda(txt(tot, './vICMS'))),
      campo('Base de Cálc. ICMS S.T.', moeda(txt(tot, './vBCST'))),
      campo('Valor do ICMS Subst.', moeda(txt(tot, './vST'))),
      campo('Valor Aprox. Tributos', moeda(txt(tot, './vTotTrib'))),
      campo('Valor Total dos Produtos', moeda(txt(tot, './vProd'))),
    ],
    [
      campo('Valor do Frete', moeda(txt(tot, './vFrete'))),
      campo('Valor do Seguro', moeda(txt(tot, './vSeg'))),
      campo('Desconto', moeda(txt(tot, './vDesc'))),
      campo('Outras Despesas', moeda(txt(tot, './vOutro'))),
      campo('Valor Total do IPI', moeda(txt(tot, './vIPI'))),
      { ...campo('Valor Total da Nota', moeda(txt(tot, './vNF'))), destaque: true },
    ],
    // Reforma tributária (NT 2025.002): só quando o XML traz o grupo de totais do IBS/CBS.
    ...(ibsTot
      ? [
          [
            campo('Base de Cálc. IBS/CBS', moeda(txt(ibsTot, './vBCIBSCBS'))),
            campo('Valor do IBS', moeda(primeiroTxt(ibsTot, './gIBS/vIBS'))),
            campo('Valor da CBS', moeda(primeiroTxt(ibsTot, './gCBS/vCBS'))),
            campo('Valor Total da NF-e c/ IBS/CBS', moeda(txt(inf, './total/vNFTot')), 3),
          ],
        ]
      : []),
  ];

  const transporte: CampoAuxiliar[][] = [
    [
      campo('Nome / Razão Social', cortar(ou(txt(transporta, './xNome')), 50), 2),
      campo('Frete por Conta', descricao(MOD_FRETE, txt(transp, './modFrete'))),
      campo('Placa do Veículo', ou(txt(veic, './placa'))),
      campo('UF', ou(txt(veic, './UF'))),
      campo('CNPJ / CPF', documento(primeiroTxt(transporta, './CNPJ', './CPF'))),
    ],
    [
      campo('Endereço', cortar(ou(txt(transporta, './xEnder')), 50), 2),
      campo('Município', ou(txt(transporta, './xMun')), 2),
      campo('UF', ou(txt(transporta, './UF'))),
      campo('Inscrição Estadual', ou(txt(transporta, './IE'))),
    ],
    [
      campo('Quantidade', ou(txt(vol, './qVol'))),
      campo('Espécie', ou(txt(vol, './esp'))),
      campo('Marca', ou(txt(vol, './marca'))),
      campo('Numeração', ou(txt(vol, './nVol'))),
      campo('Peso Bruto', decimal(txt(vol, './pesoB'), 3)),
      campo('Peso Líquido', decimal(txt(vol, './pesoL'), 3)),
    ],
  ];

  const issTot = encontrar(inf, './total/ISSQNtot');
  const issqn = issTot
    ? [
        campo('Inscrição Municipal', ou(txt(emit, './IM'))),
        campo('Valor Total dos Serviços', moeda(txt(issTot, './vServ'))),
        campo('Base de Cálculo do ISSQN', moeda(txt(issTot, './vBC'))),
        campo('Valor do ISSQN', moeda(txt(issTot, './vISS'))),
      ]
    : null;

  const nProt = txt(prot, './nProt');
  return {
    ok: true,
    dados: {
      chave,
      chaveFormatada: chave.replace(/(\d{4})(?=\d)/g, '$1 '),
      homologacao: txt(ide, './tpAmb') === '2',
      semAutorizacao: !nProt,
      marcaDagua: opcoes.cancelada ? 'CANCELADA' : null,
      emitente: { nome: nomeEmitente, linhas: enderecoLinhas(encontrar(emit, './enderEmit')) },
      tipo: tpNF === '0' ? '0 - ENTRADA' : '1 - SAÍDA',
      numero,
      serie,
      naturezaOperacao: cortar(ou(txt(ide, './natOp')), 60),
      protocolo: nProt ? `${nProt} - ${dataHora(txt(prot, './dhRecbto'))}` : TRACO,
      identificacaoEmitente: [
        campo('Inscrição Estadual', ou(txt(emit, './IE'))),
        campo('Insc. Estadual do Subst. Trib.', ou(txt(emit, './IEST'))),
        campo('CNPJ / CPF', documento(primeiroTxt(emit, './CNPJ', './CPF'))),
      ],
      destinatario,
      faturas,
      impostos,
      transporte,
      itens: encontrarTodos(inf, './det').map(lerItem),
      issqn,
      informacoesComplementares: informacoesComplementares(inf),
      reservadoFisco: ou(txt(encontrar(inf, './infAdic'), './infAdFisco')),
      canhoto:
        `RECEBEMOS DE ${nomeEmitente} OS PRODUTOS E/OU SERVIÇOS CONSTANTES DA NOTA FISCAL ELETRÔNICA INDICADA AO LADO. ` +
        `EMISSÃO: ${data(txt(ide, './dhEmi') ?? txt(ide, './dEmi'))} - DEST./REM.: ${nomeDest} - VALOR TOTAL: ${moeda(txt(tot, './vNF'))}`,
    },
  };
}

export function lerDanfeXml(xml: string, opcoes: OpcoesDanfe = {}): LeituraDanfe {
  try {
    return lerDanfe(lerXml(xml), opcoes);
  } catch (e) {
    return { ok: false, erro: e instanceof XmlMalFormado ? `XML mal formado: ${e.message}` : `Não consegui abrir o XML (${String(e)})` };
  }
}
