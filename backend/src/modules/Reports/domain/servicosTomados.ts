import { TipoDFe } from '@modules/NFeRecepcao/domain/nfe-recepcao-enums';
import { valoresDoDocumento } from '@modules/NFeRecepcao/domain/valoresDocumento';

import { somaDecimal } from './compraXmlParser';
import type { Linha, Totais } from './comprasRelatorios';

/** NFS-e tomada como vem do banco, com a data já em horário de Brasília. */
export interface ServicoDocumento {
  id: string;
  tipo: TipoDFe;
  numero: string | null;
  data: string;
  prestador: string;
  cnpj: string;
  uf: string | null;
  valorTotal: string;
  xmlCompleto: string | null;
}

/**
 * Serviços tomados: uma linha por NFS-e recebida, com ISS e retenções lidos do XML do
 * padrão nacional. NFS-e municipal (ou sem XML) entra só com o valor do cabeçalho.
 */
export function servicosTomados(docs: ServicoDocumento[]): { totals: Totais; rows: Linha[] } {
  const rows: Linha[] = docs.map((doc) => {
    const v = valoresDoDocumento(doc.tipo, doc.xmlCompleto);
    const lido = v.valorServicos !== null;
    return {
      id: doc.id,
      numero: doc.numero,
      data: doc.data,
      prestador: doc.prestador,
      cnpj: doc.cnpj,
      uf: doc.uf,
      municipio: v.municipioServico,
      codigoServico: v.codigoServico,
      servico: v.descricaoServico,
      valorServicos: v.valorServicos ?? doc.valorTotal,
      valorIss: v.valorIss,
      issRetido: v.issRetido === null ? null : v.issRetido ? 'Retido' : 'Não retido',
      valorIrrf: v.valorIrrf,
      valorPis: v.valorPisRetido,
      valorCofins: v.valorCofinsRetido,
      valorCsll: v.valorCsllRetido,
      valorInss: v.valorInssRetido,
      valorRetencoes: v.valorRetencoes,
      valorLiquido: v.valorLiquido ?? doc.valorTotal,
      xml: lido ? 'Completo' : doc.tipo === TipoDFe.NFSE_MUNICIPAL ? 'Municipal' : 'Só resumo',
      temXml: doc.xmlCompleto ? 1 : 0,
      tipo: doc.tipo,
    };
  });

  const soma = (key: string): string => somaDecimal(rows.map((row) => row[key] as string | null));
  const issRetido = somaDecimal(
    rows.filter((row) => row.issRetido === 'Retido').map((row) => row.valorIss as string | null),
  );
  return {
    totals: {
      notas: rows.length,
      prestadores: new Set(rows.map((row) => row.cnpj)).size,
      semXml: rows.filter((row) => row.xml !== 'Completo').length,
      valorServicos: soma('valorServicos'),
      valorIss: soma('valorIss'),
      valorIssRetido: issRetido,
      valorRetencoes: soma('valorRetencoes'),
      valorLiquido: soma('valorLiquido'),
    },
    rows,
  };
}
