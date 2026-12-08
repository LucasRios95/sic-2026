import { numXml, soDigitos } from './normalizacao';
import { encontrar, encontrarTodos, lerXml, primeiroEl, txt, XmlMalFormado, type Elemento } from './elemento';
import {
  cep,
  cortar,
  data,
  dataHora,
  descricao,
  documento,
  juntar,
  moeda,
  municipioUf,
  ou,
  percentual,
  telefone,
  TRACO,
  ufDoMunicipio,
} from './formatos';

/**
 * DANFSe v2.0 (NT 008 SE/CGNFS-e) a partir do XML da NFS-e de padrão nacional.
 * A API de geração do ADN foi suspensa: cada sistema desenha o documento auxiliar
 * com os campos do próprio XML ("não poderão ser impressas informações que não
 * constem do arquivo da NFS-e"). Aqui só se lê e formata; o desenho fica na API.
 */

export interface CampoAuxiliar {
  rotulo: string;
  valor: string;
  /** Colunas ocupadas na grade de 4 colunas do DANFSe (padrão 1). */
  span?: number;
  /** Fundo cinza (NT 008, 2.2.3: "Valor Líquido da NFS-e + IBS/CBS"). */
  destaque?: boolean;
}

export interface BlocoAuxiliar {
  titulo: string;
  /** A 1ª linha começa pela célula do título (1 coluna); as demais ocupam as 4. */
  linhas: CampoAuxiliar[][];
  /** Bloco suprimido (NT 008, 2.3): só esta frase, em uma linha. */
  mensagem?: string;
}

export interface DadosDanfse {
  /** Id da NFS-e sem o prefixo "NFS" (50 dígitos). */
  chave: string;
  urlConsulta: string;
  /** tpAmb = 2: "NFS-e SEM VALIDADE JURÍDICA" no cabeçalho. */
  homologacao: boolean;
  marcaDagua: 'CANCELADA' | 'SUBSTITUÍDA' | null;
  cabecalho: { municipio: string | null; ambienteGerador: string; tipoAmbiente: string };
  /** Linhas de 3 campos ao lado do QR Code. */
  identificacao: CampoAuxiliar[][];
  blocos: BlocoAuxiliar[];
  informacoesComplementares: string;
}

export interface OpcoesDanfse {
  /** O cancelamento é um evento à parte: quem chama sabe se a nota foi cancelada. */
  cancelada?: boolean;
  substituida?: boolean;
}

export type LeituraDanfse = { ok: true; dados: DadosDanfse } | { ok: false; erro: string };

export const URL_CONSULTA_NFSE = 'https://www.nfse.gov.br/ConsultaPublica/?tpc=1&chave=';

// ---- Tabelas do leiaute (descrições impressas no lugar do código) ---------------------------
const TP_EMIT: Record<string, string> = { '1': 'Prestador', '2': 'Tomador', '3': 'Intermediário' };
const C_STAT: Record<string, string> = {
  '100': 'NFS-e Gerada',
  '101': 'NFS-e de Substituição Gerada',
  '102': 'NFS-e de Decisão Judicial ou Administrativa',
  '103': 'NFS-e Avulsa',
};
const FIN_NFSE: Record<string, string> = { '0': 'NFS-e regular' };
const AMB_GER: Record<string, string> = { '1': 'Prefeitura', '2': 'Sistema Nacional da NFS-e' };
const TP_AMB: Record<string, string> = { '1': 'Produção', '2': 'Homologação' };
const OP_SIMP_NAC: Record<string, string> = {
  '1': 'Não Optante',
  '2': 'Optante - Microempreendedor Individual (MEI)',
  '3': 'Optante - Microempresa ou Empresa de Pequeno Porte (ME/EPP)',
};
const REG_AP_TRIB_SN: Record<string, string> = {
  '1': 'Regime de apuração dos tributos federais e municipal pelo Simples Nacional',
  '2': 'Regime de apuração dos tributos federais pelo SN e o ISSQN por fora do SN conforme respectiva legislação municipal do tributo',
  '3': 'Regime de apuração dos tributos federais e municipal por fora do SN conforme respectivas legislações federal e municipal de cada tributo',
};
const REG_ESP_TRIB: Record<string, string> = {
  '0': 'Nenhum',
  '1': 'Ato Cooperado (Cooperativa)',
  '2': 'Estimativa',
  '3': 'Microempresa Municipal',
  '4': 'Notário ou Registrador',
  '5': 'Profissional Autônomo',
  '6': 'Sociedade de Profissionais',
  '9': 'Outros',
};
const TRIB_ISSQN: Record<string, string> = {
  '1': 'Operação Tributável',
  '2': 'Imunidade',
  '3': 'Exportação de Serviço',
  '4': 'Não Incidência',
};
const TP_IMUNIDADE: Record<string, string> = {
  '0': 'Imunidade (tipo não informado)',
  '1': 'Patrimônio, renda ou serviços, uns dos outros',
  '2': 'Templos de qualquer culto',
  '3': 'Patrimônio, renda ou serviços dos partidos políticos, sindicatos, instituições de educação e assistência social',
  '4': 'Livros, jornais, periódicos e o papel destinado a sua impressão',
  '5': 'Fonogramas e videofonogramas musicais produzidos no Brasil',
};
const TP_SUSP: Record<string, string> = {
  '1': 'Exigibilidade Suspensa por Decisão Judicial',
  '2': 'Exigibilidade Suspensa por Processo Administrativo',
};
const TP_BM: Record<string, string> = {
  '1': 'Isenção',
  '2': 'Redução da BC em percentual',
  '3': 'Redução da BC em valor',
  '4': 'Alíquota Diferenciada',
};
const TP_RET_ISSQN: Record<string, string> = { '1': 'Não Retido', '2': 'Retido pelo Tomador', '3': 'Retido pelo Intermediário' };
// NT 007/2026 criou os códigos 0 e 3 a 9 (combinações); 4 a 9 saem como "Código n" até a tabela oficial ser conferida.
const TP_RET_PIS_COFINS: Record<string, string> = {
  '0': 'PIS/COFINS/CSLL Não Retidos',
  '1': 'PIS/COFINS Retido',
  '2': 'PIS/COFINS Não Retido',
  '3': 'PIS/COFINS/CSLL Retidos',
};

const campo = (rotulo: string, valor: string, span = 1): CampoAuxiliar => (span === 1 ? { rotulo, valor } : { rotulo, valor, span });
const linhaVazia = (linha: CampoAuxiliar[]) => linha.every((c) => !c.valor || c.valor === TRACO);

function codigoTribNac(v: string | null): string | null {
  const d = soDigitos(v);
  return d.length === 6 ? `${d.slice(0, 2)}.${d.slice(2, 4)}.${d.slice(4)}` : v;
}

function codigoNbs(v: string | null): string {
  const d = soDigitos(v);
  return d.length === 9 ? `${d.slice(0, 1)}.${d.slice(1, 5)}.${d.slice(5, 7)}.${d.slice(7)}` : ou(v);
}

/** Endereço (`end` da DPS ou `enderNac` do emitente) em três campos do DANFSe. */
function endereco(end: Elemento | null) {
  const nac = encontrar(end, './endNac');
  const ext = encontrar(end, './endExt');
  const cMun = txt(nac, './cMun') ?? txt(end, './cMun');
  const municipio = ext ? ou(txt(ext, './xCidade')) : municipioUf(cMun);
  const codigoCep = ext ? ou(txt(ext, './cEndPost')) : juntar([cMun, cep(txt(nac, './CEP') ?? txt(end, './CEP'))]);
  const logradouro = juntar([txt(end, './xLgr'), txt(end, './nro'), txt(end, './xCpl'), txt(end, './xBairro')], ', ');
  return { municipio, codigoCep, logradouro: cortar(logradouro, 80) };
}

const docDe = (g: Elemento | null) => documento(txt(g, './CNPJ') ?? txt(g, './CPF') ?? txt(g, './NIF'));

/** Tomador, intermediário e destinatário: mesmas três linhas (o destinatário não tem inscrição municipal). */
function blocoParte(titulo: string, g: Elemento | null, naoIdentificado: string, comIm = true): BlocoAuxiliar {
  if (!g) return { titulo, linhas: [], mensagem: naoIdentificado };
  const e = endereco(encontrar(g, './end'));
  return {
    titulo,
    linhas: [
      comIm
        ? [campo('CNPJ / CPF / NIF', docDe(g)), campo('Indicador Municipal', ou(txt(g, './IM'))), campo('Telefone', telefone(txt(g, './fone')))]
        : [campo('CNPJ / CPF / NIF', docDe(g), 2), campo('Telefone', telefone(txt(g, './fone')))],
      [campo('Nome / Nome Empresarial', cortar(ou(txt(g, './xNome')), 80), 2), campo('Município', e.municipio), campo('Código IBGE / CEP', e.codigoCep)],
      [campo('Endereço', e.logradouro, 2), campo('E-mail', ou(txt(g, './email')), 2)],
    ],
  };
}

function blocoPrestador(prest: Elemento | null, emit: Elemento | null): BlocoAuxiliar {
  // Quando o próprio prestador emite, a DPS traz só CNPJ e regime; nome e endereço vêm do <emit> da NFS-e.
  const de = (caminho: string) => txt(prest, caminho) ?? txt(emit, caminho);
  const e = endereco(primeiroEl(prest, './end') ?? encontrar(emit, './enderNac'));
  const reg = encontrar(prest, './regTrib');
  return {
    titulo: 'PRESTADOR / FORNECEDOR',
    linhas: [
      [campo('CNPJ / CPF / NIF', docDe(prest ?? emit)), campo('Indicador Municipal', ou(de('./IM'))), campo('Telefone', telefone(de('./fone')))],
      [campo('Nome / Nome Empresarial', cortar(ou(de('./xNome')), 80), 2), campo('Município', e.municipio), campo('Código IBGE / CEP', e.codigoCep)],
      [campo('Endereço', e.logradouro, 2), campo('E-mail', ou(de('./email')), 2)],
      [
        campo('Simples Nacional na Data de Competência', cortar(descricao(OP_SIMP_NAC, txt(reg, './opSimpNac')), 40)),
        campo('Regime de Apuração Tributária pelo SN', cortar(descricao(REG_AP_TRIB_SN, txt(reg, './regApTribSN')), 120), 3),
      ],
    ],
  };
}

const somar = (...valores: (string | null)[]): number | null => {
  const ns = valores.map((v) => numXml(v)).filter((v): v is number => v !== null);
  return ns.length ? Math.round(ns.reduce((s, v) => s + v, 0) * 100) / 100 : null;
};

function totaisAproximados(totTrib: Elemento | null): string {
  const prefixo = 'Totais Aproximados dos Tributos cfe. Lei nº 12.741/2012:';
  const v = encontrar(totTrib, './vTotTrib');
  if (v) {
    return `${prefixo} Federais: ${moeda(txt(v, './vTotTribFed'))} ; Estaduais: ${moeda(txt(v, './vTotTribEst'))} ; Municipais: ${moeda(txt(v, './vTotTribMun'))}`;
  }
  const p = encontrar(totTrib, './pTotTrib');
  if (p) {
    return `${prefixo} Federais: ${percentual(txt(p, './pTotTribFed'))} ; Estaduais: ${percentual(txt(p, './pTotTribEst'))} ; Municipais: ${percentual(txt(p, './pTotTribMun'))}`;
  }
  const sn = txt(totTrib, './pTotTribSN');
  if (sn) return `${prefixo} Simples Nacional: ${percentual(sn)}`;
  return `${prefixo} Federais: ${TRACO} ; Estaduais: ${TRACO} ; Municipais: ${TRACO}`;
}

function informacoesComplementares(inf: Elemento, dps: Elemento | null): string {
  const serv = encontrar(dps, './serv');
  const compl = encontrar(serv, './infoCompl');
  const obra = encontrar(serv, './obra');
  const imovel = encontrar(dps, './IBSCBS/imovel');
  const partes: [string, string | null][] = [
    ['Inf. Cont.', txt(compl, './xInfComp')],
    ['NFS-e Subst.', txt(dps, './subst/chSubstda')],
    ['Doc. Ref.', txt(compl, './docRef')],
    ['Cod. Obra', txt(obra, './cObra') ?? txt(imovel, './cObra')],
    ['Insc. Imob.', txt(obra, './inscImobFisc') ?? txt(imovel, './inscImobFisc')],
    ['Cod. Evt.', txt(serv, './atvEvento/idAtvEvt')],
    ['Doc. Tec.', txt(compl, './idDocTec')],
    ['Núm. Ped.', txt(compl, './xPed')],
    ['Item Ped.', encontrarTodos(compl, './gItemPed/xItemPed').map((i) => i.texto?.trim()).filter(Boolean).join(', ') || null],
    ['Inf. A. T. Mun.', txt(inf, './xOutInf')],
  ];
  const texto = partes.filter(([, v]) => v).map(([r, v]) => `${r}: ${v}`).join(' | ');
  const totais = totaisAproximados(encontrar(dps, './valores/trib/totTrib'));
  // O limite (2000) vale para o texto livre; a linha dos totais é fixa.
  return texto ? `${cortar(texto, 1997)}\n${totais}` : totais;
}

/** NFS-e de padrão nacional → campos do DANFSe v2.0. */
export function lerDanfse(raiz: Elemento, opcoes: OpcoesDanfse = {}): LeituraDanfse {
  const inf = encontrar(raiz, './/infNFSe');
  if (!inf) return { ok: false, erro: 'XML sem <infNFSe>: não é uma NFS-e de padrão nacional.' };
  const dps = encontrar(inf, './DPS/infDPS');
  const chave = soDigitos(inf.atributos.Id ?? inf.atributos.id ?? '');
  if (chave.length !== 50) return { ok: false, erro: 'NFS-e sem chave de acesso válida (50 dígitos).' };

  const emit = encontrar(inf, './emit');
  const valoresNfse = encontrar(inf, './valores');
  const valoresDps = encontrar(dps, './valores');
  const tribMun = encontrar(valoresDps, './trib/tribMun');
  const tribFed = encontrar(valoresDps, './trib/tribFed');
  const piscofins = encontrar(tribFed, './piscofins');
  const descontos = encontrar(valoresDps, './vDescCondIncond');
  const ibsDps = encontrar(dps, './IBSCBS');
  const ibsNfse = encontrar(inf, './IBSCBS');
  const ibsValores = encontrar(ibsNfse, './valores');
  const totCibs = encontrar(ibsNfse, './totCIBS');
  const serv = encontrar(dps, './serv');
  const cServ = encontrar(serv, './cServ');
  const locPrest = encontrar(serv, './locPrest');

  const cTribNac = txt(cServ, './cTribNac');
  const tpAmb = txt(dps, './tpAmb');
  const competencia = txt(dps, './dCompet');

  const municipioEmissor =
    soDigitos(cTribNac).startsWith('99') || !txt(inf, './xLocEmi')
      ? null
      : `Município: ${juntar([txt(inf, './xLocEmi'), txt(emit, './enderNac/UF') ?? ufDoMunicipio(txt(dps, './cLocEmi'))])}`;

  const identificacao: CampoAuxiliar[][] = [
    [campo('CHAVE DE ACESSO DA NFS-e', chave, 3)],
    [campo('NÚMERO DA NFS-e', ou(txt(inf, './nNFSe'))), campo('COMPETÊNCIA DA NFS-e', data(competencia)), campo('DATA E HORA DA EMISSÃO DA NFS-e', dataHora(txt(inf, './dhProc')))],
    [campo('NÚMERO DA DPS', ou(txt(dps, './nDPS'))), campo('SÉRIE DA DPS', ou(txt(dps, './serie'))), campo('DATA E HORA DA EMISSÃO DA DPS', dataHora(txt(dps, './dhEmi')))],
    [
      campo('EMITENTE DA NFS-e', descricao(TP_EMIT, txt(dps, './tpEmit'))),
      campo('SITUAÇÃO DA NFS-e', cortar(descricao(C_STAT, txt(inf, './cStat')), 40)),
      campo('FINALIDADE', cortar(descricao(FIN_NFSE, txt(ibsDps, './finNFSe')), 40)),
    ],
  ];

  // Destinatário: grupo próprio no IBS/CBS; sem ele, é o tomador (quando há tomador).
  const toma = encontrar(dps, './toma');
  const dest = encontrar(ibsDps, './dest');
  const blocoDestinatario: BlocoAuxiliar = dest
    ? blocoParte('DESTINATÁRIO DA OPERAÇÃO', dest, '', false)
    : {
        titulo: 'DESTINATÁRIO DA OPERAÇÃO',
        linhas: [],
        mensagem: toma ? 'O DESTINATÁRIO É O PRÓPRIO TOMADOR/ADQUIRENTE DA OPERAÇÃO' : 'DESTINATÁRIO DA OPERAÇÃO NÃO IDENTIFICADO NA NFS-e',
      };

  const cLocPrest = txt(locPrest, './cLocPrestacao');
  const descTrib = txt(inf, './xTribMun') || txt(inf, './xTribNac');
  const servico: BlocoAuxiliar = {
    titulo: 'SERVIÇO PRESTADO',
    linhas: [
      [
        campo('Código de Tributação Nacional / Municipal', juntar([codigoTribNac(cTribNac), txt(cServ, './cTribMun')])),
        campo('Código da NBS', codigoNbs(txt(cServ, './cNBS'))),
        campo(
          'Local da Prestação / Sigla UF / País',
          juntar([txt(inf, './xLocPrestacao'), ufDoMunicipio(cLocPrest), txt(locPrest, './cPaisPrestacao') ?? (cLocPrest ? 'BR' : null)]),
        ),
      ],
      [campo('', cortar(ou(descTrib), 170), 4)],
      [campo('Descrição do Serviço', cortar(ou(txt(cServ, './xDescServ')), 1300), 4)],
    ],
  };

  const tribMunicipal: BlocoAuxiliar = tribMun
    ? {
        titulo: 'TRIBUTAÇÃO MUNICIPAL (ISSQN)',
        linhas: [
          [
            campo('Tipo de Tributação do ISSQN', descricao(TRIB_ISSQN, txt(tribMun, './tribISSQN'))),
            campo(
              'Município / Sigla UF / País da Incidência do ISSQN',
              juntar([txt(inf, './xLocIncid'), ufDoMunicipio(txt(inf, './cLocIncid')), txt(tribMun, './cPaisResult') ?? (txt(inf, './cLocIncid') ? 'BR' : null)]),
              2,
            ),
          ],
          [
            campo('Regime Especial de Tributação', descricao(REG_ESP_TRIB, txt(dps, './prest/regTrib/regEspTrib'))),
            campo('Tipo de Imunidade', txt(tribMun, './tpImunidade') ? cortar(descricao(TP_IMUNIDADE, txt(tribMun, './tpImunidade')), 40) : TRACO),
            campo('Suspensão da Exigibilidade', txt(tribMun, './exigSusp/tpSusp') ? cortar(descricao(TP_SUSP, txt(tribMun, './exigSusp/tpSusp')), 40) : TRACO),
            campo('Número Processo Suspensão', ou(txt(tribMun, './exigSusp/nProcesso'))),
          ],
          [
            campo('Benefício Municipal', txt(valoresNfse, './tpBM') ? cortar(descricao(TP_BM, txt(valoresNfse, './tpBM')), 40) : TRACO),
            campo('Cálculo do BM', moeda(txt(valoresNfse, './vCalcBM') ?? txt(tribMun, './BM/vRedBCBM'))),
            campo('Total Deduções/Reduções', moeda(txt(valoresDps, './vDedRed/vDR') ?? somar(txt(valoresNfse, './vCalcDR'), txt(ibsValores, './vCalcReeRepRes')))),
            campo('Desconto Incondicionado', moeda(txt(descontos, './vDescIncond'))),
          ],
          [
            campo('BC ISSQN', moeda(txt(valoresNfse, './vBC'))),
            campo('Alíquota Aplicada', percentual(txt(valoresNfse, './pAliqAplic'))),
            campo('Retenção do ISSQN', descricao(TP_RET_ISSQN, txt(tribMun, './tpRetISSQN'))),
            campo('ISSQN Apurado', moeda(txt(valoresNfse, './vISSQN'))),
          ],
        ],
      }
    : { titulo: 'TRIBUTAÇÃO MUNICIPAL (ISSQN)', linhas: [], mensagem: 'TRIBUTAÇÃO MUNICIPAL (ISSQN) - OPERAÇÃO NÃO SUJEITA AO ISSQN' };
  // Nota 5: as linhas opcionais somem quando nenhum campo delas veio no XML.
  if (tribMunicipal.linhas.length) {
    tribMunicipal.linhas = tribMunicipal.linhas.filter((l, i) => !(i === 1 || i === 2) || !linhaVazia(l));
  }

  // Nota 6: a linha de PIS/COFINS próprios vale só até o fim de 2026.
  const ate2026 = !competencia || Number(competencia.slice(0, 4)) <= 2026;
  const tribFederal: BlocoAuxiliar = {
    titulo: 'TRIBUTAÇÃO FEDERAL (EXCETO CBS)',
    linhas: [
      [
        campo('IRRF', moeda(txt(tribFed, './vRetIRRF'))),
        campo('Contribuição Previdenciária - Retida', moeda(txt(tribFed, './vRetCP'))),
        campo('Contribuições Sociais - Retidas', moeda(txt(tribFed, './vRetCSLL'))),
      ],
      ...(ate2026
        ? [
            [
              campo('PIS - Débito Apuração Própria', moeda(txt(piscofins, './vPis'))),
              campo('COFINS - Débito Apuração Própria', moeda(txt(piscofins, './vCofins'))),
              campo('Descrição Contrib. Sociais - Retidas', txt(piscofins, './tpRetPisCofins') ? cortar(descricao(TP_RET_PIS_COFINS, txt(piscofins, './tpRetPisCofins')), 40) : TRACO, 2),
            ],
          ]
        : []),
    ],
  };

  const gIbsCbs = encontrar(ibsDps, './valores/trib/gIBSCBS');
  const uf = encontrar(ibsValores, './uf');
  const mun = encontrar(ibsValores, './mun');
  const fed = encontrar(ibsValores, './fed');
  const gIbs = encontrar(totCibs, './gIBS');
  const vIbsTot = txt(gIbs, './vIBSTot');
  const vCbs = txt(totCibs, './gCBS/vCBS');
  const cLocIncid = txt(ibsNfse, './cLocalidadeIncid');
  const ibsCbs: BlocoAuxiliar = {
    titulo: 'TRIBUTAÇÃO IBS / CBS',
    linhas: [
      [
        campo('CST / cClassTrib', juntar([txt(gIbsCbs, './CST'), txt(gIbsCbs, './cClassTrib')])),
        campo(
          'Indicador de Operação / Código IBGE / Município de Incidência / UF',
          juntar([txt(ibsDps, './cIndOp'), cLocIncid, txt(ibsNfse, './xLocalidadeIncid'), ufDoMunicipio(cLocIncid)]),
          2,
        ),
      ],
      [
        campo(
          'Exclusões e Reduções da Base de Cálculo',
          ibsNfse
            ? moeda(somar(txt(descontos, './vDescIncond'), txt(ibsValores, './vCalcReeRepRes'), txt(valoresNfse, './vISSQN'), txt(piscofins, './vPis'), txt(piscofins, './vCofins')))
            : TRACO,
        ),
        campo('Base de Cálculo Após Exclusões e Reduções', moeda(txt(ibsValores, './vBC'))),
        campo('Red. Alíquota IBS / Red. Alíquota CBS', juntar([percentual(txt(uf, './pRedAliqUF')), percentual(txt(mun, './pRedAliqMun')), percentual(txt(fed, './pRedAliqCBS'))])),
        campo('Alíquota - IBS UF / IBS Mun', juntar([percentual(txt(uf, './pIBSUF')), percentual(txt(mun, './pIBSMun'))])),
      ],
      [
        campo('Alíq. Efetiva Municipal - IBS', percentual(txt(mun, './pAliqEfetMun'))),
        campo('Valor Apurado Municipal - IBS', moeda(txt(gIbs, './gIBSMunTot/vIBSMun'))),
        campo('Alíq. Efetiva Estadual - IBS', percentual(txt(uf, './pAliqEfetUF'))),
        campo('Valor Apurado Estadual - IBS', moeda(txt(gIbs, './gIBSUFTot/vIBSUF'))),
      ],
      [
        campo('Valor Total Apurado - IBS', moeda(vIbsTot)),
        campo('Alíquota - CBS', percentual(txt(fed, './pCBS'))),
        campo('Alíquota Efetiva - CBS', percentual(txt(fed, './pAliqEfetCBS'))),
        campo('Valor Total Apurado - CBS', moeda(vCbs)),
      ],
    ],
  };

  const valorTotal: BlocoAuxiliar = {
    titulo: 'VALOR TOTAL DA NFS-e',
    linhas: [
      [
        campo('Valor da Operação / Serviço', moeda(txt(valoresDps, './vServPrest/vServ'))),
        campo('Desconto Incondicionado', moeda(txt(descontos, './vDescIncond'))),
        campo('Desconto Condicionado', moeda(txt(descontos, './vDescCond'))),
      ],
      [
        campo('Total das Retenções (ISSQN / Federais)', moeda(txt(valoresNfse, './vTotalRet'))),
        campo('Valor Líquido da NFS-e', moeda(txt(valoresNfse, './vLiq'))),
        campo('Total do IBS/CBS', moeda(somar(vIbsTot, vCbs))),
        { ...campo('Valor Líquido da NFS-e + IBS/CBS', moeda(txt(totCibs, './vTotNF'))), destaque: true },
      ],
    ],
  };

  return {
    ok: true,
    dados: {
      chave,
      urlConsulta: `${URL_CONSULTA_NFSE}${chave}`,
      homologacao: tpAmb === '2',
      marcaDagua: opcoes.cancelada ? 'CANCELADA' : opcoes.substituida ? 'SUBSTITUÍDA' : null,
      cabecalho: {
        municipio: municipioEmissor,
        ambienteGerador: `Ambiente Gerador: ${descricao(AMB_GER, txt(inf, './ambGer'))}`,
        tipoAmbiente: `Tipo de Ambiente: ${descricao(TP_AMB, tpAmb)}`,
      },
      identificacao,
      blocos: [
        blocoPrestador(encontrar(dps, './prest'), emit),
        blocoParte('TOMADOR / ADQUIRENTE', toma, 'TOMADOR/ADQUIRENTE DA OPERAÇÃO NÃO IDENTIFICADO NA NFS-e'),
        blocoDestinatario,
        blocoParte('INTERMEDIÁRIO DA OPERAÇÃO', encontrar(dps, './interm'), 'INTERMEDIÁRIO DA OPERAÇÃO NÃO IDENTIFICADO NA NFS-e'),
        servico,
        tribMunicipal,
        tribFederal,
        ibsCbs,
        valorTotal,
      ],
      informacoesComplementares: informacoesComplementares(inf, dps),
    },
  };
}

export function lerDanfseXml(xml: string, opcoes: OpcoesDanfse = {}): LeituraDanfse {
  try {
    return lerDanfse(lerXml(xml), opcoes);
  } catch (e) {
    return { ok: false, erro: e instanceof XmlMalFormado ? `XML mal formado: ${e.message}` : `Não consegui abrir o XML (${String(e)})` };
  }
}
