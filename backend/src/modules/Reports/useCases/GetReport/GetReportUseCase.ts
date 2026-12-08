import { injectable } from 'tsyringe';
import type { ObjectLiteral, SelectQueryBuilder } from 'typeorm';

import { DocumentStatus, FinalidadeNFe, TipoOperacao } from '@modules/NFe/domain/nfe-enums';
import {
  ReceivedDocumentStatus,
  TipoDFe,
  TipoManifestacao,
} from '@modules/NFeRecepcao/domain/nfe-recepcao-enums';
import {
  chaveVinculo,
  type CompraDocumento,
  comprasPorNota,
  comprasPorProduto,
  lerCompras,
  type ProdutoPorGtin,
  type VinculoProduto,
} from '@modules/Reports/domain/comprasRelatorios';
import { type ServicoDocumento, servicosTomados } from '@modules/Reports/domain/servicosTomados';
import {
  type ComponenteFicha,
  comprasVinculadas,
  custoMedio,
  type MovimentoNota,
  movimentoEstoque,
  type ProdutoCadastro,
} from '@modules/Reports/domain/estoqueRelatorio';
import { materiaPrimaPorProduto } from '@modules/Reports/domain/materiaPrimaRelatorio';
import { appDataSource } from '@shared/infra/typeorm/data-source';

export type ReportType =
  | 'vendas-produto'
  | 'vendas-nota'
  | 'vendas-cliente'
  | 'notas-emitidas'
  | 'compras-nota'
  | 'compras-fornecedor'
  | 'compras-produto'
  | 'servicos-tomados'
  | 'estoque'
  | 'materia-prima'
  | 'faturamento'
  | 'apuracao'
  | 'entradas'
  | 'rankings';

export const REPORT_TYPES: ReportType[] = [
  'vendas-produto',
  'vendas-nota',
  'vendas-cliente',
  'notas-emitidas',
  'compras-nota',
  'compras-fornecedor',
  'compras-produto',
  'servicos-tomados',
  'estoque',
  'materia-prima',
  'faturamento',
  'apuracao',
  'entradas',
  'rankings',
];

/**
 * CFOPs de venda (saída), sem o ponto. Usado como regex POSIX no Postgres e também
 * vale como RegExp JS (testado em GetReportUseCase.spec).
 *  - x101–x123: vendas de produção própria/terceiros (inclui ZFM, consignação,
 *    entrega futura e venda à ordem). Fora: x124/x125 (industrialização p/ terceiros).
 *  - x401–x405: vendas com substituição tributária.
 *  - x651–x656 e x667: vendas de combustíveis/lubrificantes.
 *  - 7127: exportação sob drawback (as demais 71xx/765x já caem nas faixas acima).
 * Remessas, transferências, bonificações (x910) e simples faturamento (x922) ficam
 * de fora — não são venda da mercadoria.
 */
export const CFOP_VENDA_REGEX = '^([567](10[1-9]|11[0-9]|12[0-3]|40[1-5]|65[1-6]|667)|7127)$';

/**
 * Parte do valor da nota que cabe ao item: produto − desconto + ST + IPI + frete +
 * seguro + outras despesas. Numa nota só de venda, a soma bate com o vNF (fora FCP-ST
 * e II, que não se aplicam às vendas do sistema).
 */
const ITEM_TOTAL_NOTA_SQL =
  '(item.valor_total - item.valor_desconto + COALESCE(item.valor_icms_st, 0) + ' +
  'COALESCE(item.valor_ipi, 0) + item.valor_frete + item.valor_seguro + item.valor_outros)';

/** Soma que nunca volta nula, em texto para não perder casas (numeric → JS). */
const soma = (expr: string): string => `COALESCE(SUM(${expr}), 0)::text`;

const dataBr = (expr: string): string =>
  `to_char(${expr} AT TIME ZONE 'America/Sao_Paulo', 'DD/MM/YYYY')`;

interface IRequest {
  companyId: string;
  type: ReportType;
  from: Date;
  to: Date;
}

export interface ReportResponse {
  type: ReportType;
  from: string;
  to: string;
  totals: Record<string, string | number>;
  rows: Array<Record<string, string | number | null>>;
}

@injectable()
export class GetReportUseCase {
  async execute(request: IRequest): Promise<ReportResponse> {
    switch (request.type) {
      case 'vendas-produto':
        return this.vendasPorProduto(request);
      case 'vendas-nota':
        return this.vendasPorNota(request);
      case 'vendas-cliente':
        return this.vendasPorCliente(request);
      case 'notas-emitidas':
        return this.notasEmitidas(request);
      case 'compras-nota':
        return this.comprasNota(request);
      case 'compras-fornecedor':
        return this.comprasFornecedor(request);
      case 'compras-produto':
        return this.comprasProduto(request);
      case 'servicos-tomados':
        return this.servicosTomados(request);
      case 'estoque':
        return this.estoque(request);
      case 'materia-prima':
        return this.materiaPrima(request);
      case 'faturamento':
        return this.faturamento(request);
      case 'apuracao':
        return this.apuracao(request);
      case 'entradas':
        return this.entradas(request);
      case 'rankings':
        return this.rankings(request);
      default:
        return assertNever(request.type);
    }
  }

  /**
   * Vendas por produto: itens de NF-e autorizadas, de saída, finalidade normal e CFOP
   * de venda. Agrupa pelo produto cadastrado (código/descrição atuais do cadastro);
   * item sem vínculo agrupa pelo código impresso na nota. A unidade entra no grupo
   * para não somar quantidades de unidades diferentes (CX e UN do mesmo produto).
   */
  private async vendasPorProduto(request: IRequest): Promise<ReportResponse> {
    const base = this.itensDeVenda(request);

    const totals = await base
      .clone()
      .select('COUNT(DISTINCT nfe.id)::int', 'notas')
      .addSelect('COUNT(DISTINCT nfe.customer_id)::int', 'clientes')
      .addSelect('COALESCE(SUM(item.valor_total), 0)::text', 'valorBruto')
      .addSelect('COALESCE(SUM(item.valor_desconto), 0)::text', 'descontos')
      .addSelect('COALESCE(SUM(item.valor_total - item.valor_desconto), 0)::text', 'valorLiquido')
      .addSelect(soma(ITEM_TOTAL_NOTA_SQL), 'totalNota')
      .getRawOne<Record<string, string | number>>();

    const valorLiquidoSql = 'COALESCE(SUM(item.valor_total - item.valor_desconto), 0)';
    const produtos = await base
      .clone()
      .leftJoin('products', 'product', 'product.id = item.product_id')
      .select('COALESCE(MAX(product.codigo), MAX(item.codigo))', 'codigo')
      .addSelect('COALESCE(MAX(product.descricao), MAX(item.descricao))', 'descricao')
      .addSelect('COALESCE(MAX(product.ncm), MAX(item.ncm))', 'ncm')
      .addSelect('MAX(product.codigo_barras)', 'ean')
      .addSelect('MAX(product.dun)', 'dun')
      .addSelect('item.unidade_comercial', 'unidade')
      .addSelect('COUNT(DISTINCT nfe.id)::int', 'notas')
      .addSelect('COALESCE(SUM(item.quantidade_comercial), 0)::text', 'quantidade')
      .addSelect(
        'CASE WHEN SUM(item.quantidade_comercial) > 0 ' +
          'THEN ROUND(SUM(item.valor_total) / SUM(item.quantidade_comercial), 2) END::text',
        'precoMedio',
      )
      .addSelect('COALESCE(SUM(item.valor_total), 0)::text', 'valorBruto')
      .addSelect('COALESCE(SUM(item.valor_desconto), 0)::text', 'descontos')
      .addSelect(`${valorLiquidoSql}::text`, 'valorLiquido')
      .addSelect(soma('item.valor_icms_st'), 'valorIcmsSt')
      .addSelect(soma('item.valor_ipi'), 'valorIpi')
      .addSelect(soma(ITEM_TOTAL_NOTA_SQL), 'totalNota')
      .addSelect(dataBr('MAX(nfe.dh_emissao)'), 'ultimaVenda')
      .groupBy("COALESCE(item.product_id::text, 'cod:' || item.codigo)")
      .addGroupBy('item.unidade_comercial')
      .orderBy(valorLiquidoSql, 'DESC')
      .getRawMany<Record<string, string | number | null>>();

    const totalLiquido = Number(totals?.valorLiquido ?? 0);
    const rows = produtos.map((row, index) => ({
      posicao: index + 1,
      ...row,
      participacao:
        totalLiquido > 0
          ? ((Number(row.valorLiquido ?? 0) / totalLiquido) * 100).toFixed(2)
          : '0.00',
    }));

    return this.response(request, { produtos: rows.length, ...(totals ?? {}) }, rows);
  }

  /**
   * Itens de venda: NF-e autorizada, de saída, finalidade normal e CFOP de venda.
   * Base comum dos relatórios de vendas (por produto, por nota e por cliente).
   */
  private itensDeVenda(request: IRequest): SelectQueryBuilder<ObjectLiteral> {
    return appDataSource
      .createQueryBuilder()
      .from('nfe_items', 'item')
      .innerJoin('nfes', 'nfe', 'nfe.id = item.nfe_id')
      .where('nfe.company_id = :companyId', { companyId: request.companyId })
      .andWhere('nfe.status = :status', { status: DocumentStatus.AUTHORIZED })
      .andWhere('nfe.tipo_operacao = :saida', { saida: TipoOperacao.SAIDA })
      .andWhere('nfe.finalidade = :normal', { normal: FinalidadeNFe.NORMAL })
      .andWhere('item.cfop ~ :cfopVenda', { cfopVenda: CFOP_VENDA_REGEX })
      .andWhere('nfe.dh_emissao BETWEEN :from AND :to', {
        from: request.from,
        to: request.to,
      });
  }

  /**
   * Vendas por nota (o "Faturamento" do SIC WEB): uma linha por NF-e de venda, com os
   * tributos somados só dos itens de venda. Numa nota que mistura venda e bonificação,
   * a bonificação fica de fora, como no relatório por produto.
   */
  private async vendasPorNota(request: IRequest): Promise<ReportResponse> {
    const base = this.itensDeVenda(request).leftJoin(
      'customers',
      'customer',
      'customer.id = nfe.customer_id',
    );

    const totals = await base
      .clone()
      .select('COUNT(DISTINCT nfe.id)::int', 'notas')
      .addSelect(soma('item.base_icms'), 'baseIcms')
      .addSelect(soma('item.valor_icms'), 'valorIcms')
      .addSelect(soma('item.valor_icms_st'), 'valorIcmsSt')
      .addSelect(soma('item.valor_ipi'), 'valorIpi')
      .addSelect(soma('item.valor_pis'), 'valorPis')
      .addSelect(soma('item.valor_cofins'), 'valorCofins')
      .addSelect(soma('item.valor_total - item.valor_desconto'), 'valorLiquido')
      .addSelect(soma(ITEM_TOTAL_NOTA_SQL), 'totalNota')
      .getRawOne<Record<string, string | number>>();

    const rows = await base
      .clone()
      .select('nfe.numero::text', 'numero')
      .addSelect('nfe.serie', 'serie')
      .addSelect(dataBr('nfe.dh_emissao'), 'data')
      .addSelect("COALESCE(customer.nome_razao, 'Sem cliente vinculado')", 'cliente')
      .addSelect('customer.cnpj_cpf', 'cnpjCpf')
      .addSelect('customer.uf', 'uf')
      .addSelect("string_agg(DISTINCT item.cfop, ', ' ORDER BY item.cfop)", 'cfops')
      .addSelect(soma('item.base_icms'), 'baseIcms')
      .addSelect(soma('item.valor_icms'), 'valorIcms')
      .addSelect(soma('item.valor_icms_st'), 'valorIcmsSt')
      .addSelect(soma('item.valor_ipi'), 'valorIpi')
      .addSelect(soma('item.valor_pis'), 'valorPis')
      .addSelect(soma('item.valor_cofins'), 'valorCofins')
      .addSelect(soma('item.valor_ibs'), 'valorIbs')
      .addSelect(soma('item.valor_cbs'), 'valorCbs')
      .addSelect(soma('item.valor_total'), 'valorProdutos')
      .addSelect(soma('item.valor_desconto'), 'descontos')
      .addSelect(soma(ITEM_TOTAL_NOTA_SQL), 'totalNota')
      .groupBy('nfe.id')
      .addGroupBy('customer.id')
      .orderBy('nfe.dh_emissao', 'ASC')
      .addOrderBy('nfe.numero', 'ASC')
      .getRawMany<Record<string, string | number | null>>();

    return this.response(request, totals ?? {}, rows);
  }

  /** Vendas por cliente: total vendido a cada destinatário no período. */
  private async vendasPorCliente(request: IRequest): Promise<ReportResponse> {
    const base = this.itensDeVenda(request).leftJoin(
      'customers',
      'customer',
      'customer.id = nfe.customer_id',
    );

    const totals = await base
      .clone()
      .select('COUNT(DISTINCT nfe.customer_id)::int', 'clientes')
      .addSelect('COUNT(DISTINCT nfe.id)::int', 'notas')
      .addSelect(soma('item.valor_total - item.valor_desconto'), 'valorLiquido')
      .addSelect(soma(ITEM_TOTAL_NOTA_SQL), 'totalNota')
      .getRawOne<Record<string, string | number>>();

    const totalNotaSql = soma(ITEM_TOTAL_NOTA_SQL).replace('::text', '');
    const clientes = await base
      .clone()
      .select("COALESCE(customer.nome_razao, 'Sem cliente vinculado')", 'cliente')
      .addSelect('customer.cnpj_cpf', 'cnpjCpf')
      .addSelect('customer.uf', 'uf')
      .addSelect('COUNT(DISTINCT nfe.id)::int', 'notas')
      .addSelect(soma('item.valor_total'), 'valorProdutos')
      .addSelect(soma('item.valor_desconto'), 'descontos')
      .addSelect(soma('item.valor_total - item.valor_desconto'), 'valorLiquido')
      .addSelect(soma('item.valor_icms_st'), 'valorIcmsSt')
      .addSelect(soma('item.valor_ipi'), 'valorIpi')
      .addSelect(`${totalNotaSql}::text`, 'totalNota')
      .addSelect(dataBr('MAX(nfe.dh_emissao)'), 'ultimaVenda')
      .groupBy('customer.id')
      .orderBy(totalNotaSql, 'DESC')
      .getRawMany<Record<string, string | number | null>>();

    const totalGeral = Number(totals?.totalNota ?? 0);
    const rows = clientes.map((row, index) => ({
      posicao: index + 1,
      ...row,
      participacao:
        totalGeral > 0 ? ((Number(row.totalNota ?? 0) / totalGeral) * 100).toFixed(2) : '0.00',
    }));

    return this.response(request, totals ?? {}, rows);
  }

  /**
   * Notas emitidas (o "NFe totais" do SIC WEB): toda NF-e autorizada no período, de
   * entrada ou saída, com os totais do cabeçalho da nota.
   */
  private async notasEmitidas(request: IRequest): Promise<ReportResponse> {
    const base = appDataSource
      .createQueryBuilder()
      .from('nfes', 'nfe')
      .leftJoin('customers', 'customer', 'customer.id = nfe.customer_id')
      .where('nfe.company_id = :companyId', { companyId: request.companyId })
      .andWhere('nfe.status = :status', { status: DocumentStatus.AUTHORIZED })
      .andWhere('nfe.dh_emissao BETWEEN :from AND :to', {
        from: request.from,
        to: request.to,
      });

    const totals = await base
      .clone()
      .select('COUNT(*)::int', 'notas')
      .addSelect(soma('nfe.valor_icms'), 'valorIcms')
      .addSelect(soma('nfe.valor_icms_st'), 'valorIcmsSt')
      .addSelect(soma('nfe.valor_ipi'), 'valorIpi')
      .addSelect(soma('nfe.valor_produtos'), 'valorProdutos')
      .addSelect(soma('nfe.valor_total'), 'valorTotal')
      .getRawOne<Record<string, string | number>>();

    const rows = await base
      .clone()
      .select('nfe.numero::text', 'numero')
      .addSelect('nfe.serie', 'serie')
      .addSelect(dataBr('nfe.dh_emissao'), 'data')
      .addSelect(
        `CASE nfe.tipo_operacao WHEN '${TipoOperacao.ENTRADA}' THEN 'Entrada' ELSE 'Saída' END`,
        'tipo',
      )
      .addSelect('nfe.natureza_operacao', 'natureza')
      .addSelect(
        "(SELECT string_agg(DISTINCT i.cfop, ', ' ORDER BY i.cfop) FROM nfe_items i WHERE i.nfe_id = nfe.id)",
        'cfops',
      )
      .addSelect("COALESCE(customer.nome_razao, 'Sem destinatário vinculado')", 'destinatario')
      .addSelect('customer.cnpj_cpf', 'cnpjCpf')
      .addSelect('nfe.base_icms::text', 'baseIcms')
      .addSelect('nfe.valor_icms::text', 'valorIcms')
      .addSelect('nfe.valor_icms_st::text', 'valorIcmsSt')
      .addSelect('nfe.valor_ipi::text', 'valorIpi')
      .addSelect('nfe.valor_pis::text', 'valorPis')
      .addSelect('nfe.valor_cofins::text', 'valorCofins')
      .addSelect('nfe.valor_ibs::text', 'valorIbs')
      .addSelect('nfe.valor_cbs::text', 'valorCbs')
      .addSelect('nfe.valor_produtos::text', 'valorProdutos')
      .addSelect('nfe.valor_total::text', 'valorTotal')
      .orderBy('nfe.dh_emissao', 'ASC')
      .addOrderBy('nfe.numero', 'ASC')
      .getRawMany<Record<string, string | number | null>>();

    return this.response(request, totals ?? {}, rows);
  }

  /**
   * NF-e de compra no período: modelo 55 recebida contra o CNPJ da empresa, fora as
   * devolvidas e as que a empresa manifestou como desconhecidas ou não realizadas.
   */
  private async notasDeCompra(request: IRequest): Promise<CompraDocumento[]> {
    const query = this.comprasBase(request)
      .select('doc.id', 'id')
      .addSelect('doc.numero', 'numero')
      .addSelect('doc.serie', 'serie')
      .addSelect(dataBr('doc.dh_emissao'), 'data')
      .addSelect('doc.dh_emissao', 'dhEmissao')
      .addSelect('doc.emitente_nome', 'fornecedor')
      .addSelect('doc.emitente_cnpj', 'cnpj')
      .addSelect('doc.emitente_uf', 'uf')
      .addSelect('doc.status', 'status')
      .addSelect('doc.valor_total::text', 'valorTotal')
      .addSelect('doc.xml_completo', 'xmlCompleto')
      .orderBy('doc.dh_emissao', 'ASC')
      .addOrderBy('doc.numero', 'ASC');

    const docs = await query.getRawMany<CompraDocumento>();
    return docs.map((doc) => ({ ...doc, dhEmissao: new Date(doc.dhEmissao) }));
  }

  private comprasBase(request: IRequest): SelectQueryBuilder<ObjectLiteral> {
    return appDataSource
      .createQueryBuilder()
      .from('received_documents', 'doc')
      .where('doc.company_id = :companyId', { companyId: request.companyId })
      .andWhere('doc.tipo = :nfe', { nfe: TipoDFe.NFE_55 })
      .andWhere('doc.status <> :devolvido', { devolvido: ReceivedDocumentStatus.DEVOLVIDO })
      .andWhere(
        'NOT EXISTS (SELECT 1 FROM dfe_manifestations m WHERE m.received_document_id = doc.id ' +
          'AND m.status = :manifestada AND m.tipo IN (:...recusas))',
        {
          manifestada: DocumentStatus.AUTHORIZED,
          recusas: [
            TipoManifestacao.DESCONHECIMENTO_OPERACAO,
            TipoManifestacao.OPERACAO_NAO_REALIZADA,
          ],
        },
      )
      .andWhere('doc.dh_emissao BETWEEN :from AND :to', {
        from: request.from,
        to: request.to,
      });
  }

  /**
   * Serviços tomados: NFS-e recebidas (Portal Nacional ou importadas) no período, fora as
   * devolvidas, com ISS e retenções do XML.
   */
  private async servicosTomados(request: IRequest): Promise<ReportResponse> {
    const docs = await appDataSource
      .createQueryBuilder()
      .from('received_documents', 'doc')
      .select('doc.id', 'id')
      .addSelect('doc.tipo', 'tipo')
      .addSelect('doc.numero', 'numero')
      .addSelect(dataBr('doc.dh_emissao'), 'data')
      .addSelect('doc.emitente_nome', 'prestador')
      .addSelect('doc.emitente_cnpj', 'cnpj')
      .addSelect('doc.emitente_uf', 'uf')
      .addSelect('doc.valor_total::text', 'valorTotal')
      .addSelect('doc.xml_completo', 'xmlCompleto')
      .where('doc.company_id = :companyId', { companyId: request.companyId })
      .andWhere('doc.tipo IN (:...nfse)', {
        nfse: [TipoDFe.NFSE_NACIONAL, TipoDFe.NFSE_MUNICIPAL],
      })
      .andWhere('doc.status <> :devolvido', { devolvido: ReceivedDocumentStatus.DEVOLVIDO })
      .andWhere('doc.dh_emissao BETWEEN :from AND :to', { from: request.from, to: request.to })
      .orderBy('doc.dh_emissao', 'ASC')
      .addOrderBy('doc.numero', 'ASC')
      .getRawMany<ServicoDocumento>();
    const { totals, rows } = servicosTomados(docs);
    return this.response(request, totals, rows);
  }

  /** Compras por nota: tributos e totais lidos do XML de cada NF-e recebida. */
  private async comprasNota(request: IRequest): Promise<ReportResponse> {
    const { totals, rows } = comprasPorNota(lerCompras(await this.notasDeCompra(request)));
    return this.response(request, totals, rows);
  }

  /** Compras por produto: itens dos XMLs agrupados por fornecedor + código + unidade. */
  private async comprasProduto(request: IRequest): Promise<ReportResponse> {
    const [docs, vinculos, produtosPorGtin] = await Promise.all([
      this.notasDeCompra(request),
      this.vinculosFornecedor(request.companyId),
      this.produtosPorGtin(request.companyId),
    ]);
    const { totals, rows } = comprasPorProduto(lerCompras(docs), vinculos, produtosPorGtin);
    return this.response(request, totals, rows);
  }

  /**
   * Produtos ativos do cadastro indexados pelo EAN e pelo DUN, para sugerir o vínculo do
   * item comprado. Se o mesmo código estiver no EAN de um produto e no DUN de outro, vale
   * o EAN.
   */
  private async produtosPorGtin(companyId: string): Promise<Map<string, ProdutoPorGtin>> {
    const produtos = await appDataSource
      .createQueryBuilder()
      .from('products', 'product')
      .where('product.company_id = :companyId', { companyId })
      .andWhere('product.deleted_at IS NULL')
      .andWhere('(product.codigo_barras IS NOT NULL OR product.dun IS NOT NULL)')
      .select('product.id', 'productId')
      .addSelect('product.codigo', 'codigo')
      .addSelect('product.descricao', 'descricao')
      .addSelect('product.codigo_barras', 'ean')
      .addSelect('product.dun', 'dun')
      .getRawMany<{
        productId: string;
        codigo: string;
        descricao: string;
        ean: string | null;
        dun: string | null;
      }>();

    const mapa = new Map<string, ProdutoPorGtin>();
    for (const { productId, codigo, descricao, dun } of produtos) {
      if (dun && !mapa.has(dun)) mapa.set(dun, { productId, codigo, descricao, campo: 'DUN' });
    }
    for (const { productId, codigo, descricao, ean } of produtos) {
      if (ean) mapa.set(ean, { productId, codigo, descricao, campo: 'EAN' });
    }
    return mapa;
  }

  /** Vínculos item do fornecedor → produto do cadastro, por CNPJ|código. */
  private async vinculosFornecedor(companyId: string): Promise<Map<string, VinculoProduto>> {
    const links = await appDataSource
      .createQueryBuilder()
      .from('supplier_product_links', 'link')
      .innerJoin('products', 'product', 'product.id = link.product_id')
      .where('link.company_id = :companyId', { companyId })
      .select('link.id', 'vinculoId')
      .addSelect('link.emitente_cnpj', 'cnpj')
      .addSelect('link.codigo_fornecedor', 'codigo')
      .addSelect('link.product_id', 'productId')
      .addSelect('product.codigo', 'produtoCodigo')
      .addSelect('product.descricao', 'produtoDescricao')
      .addSelect('product.unidade_comercial', 'produtoUnidade')
      .addSelect('link.fator_conversao::text', 'fatorConversao')
      .getRawMany<VinculoProduto & { cnpj: string; codigo: string }>();
    return new Map(
      links.map(({ cnpj, codigo, ...vinculo }) => [chaveVinculo(cnpj, codigo), vinculo]),
    );
  }

  /**
   * Movimento de estoque do período (o "Relatório de Estoque" do SIC WEB): compras
   * vinculadas, notas emitidas e consumo pela ficha técnica. Ver `movimentoEstoque`.
   *
   * Notas emitidas que movimentam estoque: autorizadas, finalidade normal ou devolução,
   * item com produto do cadastro. Fora: simples faturamento (x922 — a mercadoria sai
   * depois, na remessa) e serviço (x933).
   */
  private async estoque(request: IRequest): Promise<ReportResponse> {
    const [docs, vinculos, movimentos, fichas] = await Promise.all([
      this.notasDeCompra(request),
      this.vinculosFornecedor(request.companyId),
      this.movimentosEmitidos(request),
      this.fichasTecnicas(request.companyId),
    ]);

    const produtos = await this.cadastroDosProdutos(request.companyId, [
      ...Array.from(vinculos.values()).map((vinculo) => vinculo.productId),
      ...movimentos.map((movimento) => movimento.productId),
      ...fichas.flatMap((ficha) => [ficha.productId, ficha.componentId]),
    ]);

    const { totals, rows } = movimentoEstoque({
      compras: lerCompras(docs),
      vinculos,
      movimentos,
      fichas,
      produtos,
    });
    return this.response(request, totals, rows);
  }

  /**
   * Matéria-prima por produto: consumo dos componentes da ficha técnica pelas saídas do
   * período (mesmas notas do relatório de estoque), com o custo estimado pelo custo médio
   * das compras vinculadas no período. Ver `materiaPrimaPorProduto`.
   */
  private async materiaPrima(request: IRequest): Promise<ReportResponse> {
    const [docs, vinculos, movimentos, fichas] = await Promise.all([
      this.notasDeCompra(request),
      this.vinculosFornecedor(request.companyId),
      this.movimentosEmitidos(request),
      this.fichasTecnicas(request.companyId),
    ]);
    const saidas = movimentos.filter((movimento) => movimento.tipo === 'SAIDA');

    const produtos = await this.cadastroDosProdutos(request.companyId, [
      ...saidas.map((saida) => saida.productId),
      ...fichas.flatMap((ficha) => [ficha.productId, ficha.componentId]),
    ]);

    const { porProduto } = comprasVinculadas(lerCompras(docs), vinculos);
    const custos = new Map(
      Array.from(porProduto.entries()).map(([productId, compra]) => [
        productId,
        custoMedio(compra),
      ]),
    );

    const { totals, rows } = materiaPrimaPorProduto({ saidas, fichas, produtos, custos });
    return this.response(request, totals, rows);
  }

  /**
   * Quantidades das NF-e emitidas que movimentam estoque, por produto, tipo e unidade:
   * autorizadas, finalidade normal ou devolução, item com produto do cadastro. Fora:
   * simples faturamento (x922 — a mercadoria sai depois, na remessa) e serviço (x933).
   */
  private movimentosEmitidos(request: IRequest): Promise<MovimentoNota[]> {
    return appDataSource
      .createQueryBuilder()
      .from('nfe_items', 'item')
      .innerJoin('nfes', 'nfe', 'nfe.id = item.nfe_id')
      .where('nfe.company_id = :companyId', { companyId: request.companyId })
      .andWhere('nfe.status = :status', { status: DocumentStatus.AUTHORIZED })
      .andWhere('nfe.finalidade IN (:...finalidades)', {
        finalidades: [FinalidadeNFe.NORMAL, FinalidadeNFe.DEVOLUCAO],
      })
      .andWhere('item.product_id IS NOT NULL')
      .andWhere("item.cfop !~ '^[1-7](922|933)$'")
      .andWhere('nfe.dh_emissao BETWEEN :from AND :to', {
        from: request.from,
        to: request.to,
      })
      .select('item.product_id', 'productId')
      .addSelect('nfe.tipo_operacao', 'tipo')
      .addSelect('item.unidade_comercial', 'unidade')
      .addSelect('SUM(item.quantidade_comercial)::text', 'quantidade')
      .groupBy('item.product_id')
      .addGroupBy('nfe.tipo_operacao')
      .addGroupBy('item.unidade_comercial')
      .getRawMany<MovimentoNota>();
  }

  private fichasTecnicas(companyId: string): Promise<ComponenteFicha[]> {
    return appDataSource
      .createQueryBuilder()
      .from('product_components', 'pc')
      .where('pc.company_id = :companyId', { companyId })
      .select('pc.product_id', 'productId')
      .addSelect('pc.component_id', 'componentId')
      .addSelect('pc.quantidade::text', 'quantidade')
      .getRawMany<ComponenteFicha>();
  }

  /** Código, descrição, unidade, EAN e DUN dos produtos citados, indexados pelo id. */
  private async cadastroDosProdutos(
    companyId: string,
    productIds: string[],
  ): Promise<Map<string, ProdutoCadastro>> {
    const ids = Array.from(new Set(productIds));
    if (ids.length === 0) return new Map();
    const cadastro = await appDataSource
      .createQueryBuilder()
      .from('products', 'product')
      .where('product.company_id = :companyId', { companyId })
      .andWhere('product.id IN (:...ids)', { ids })
      .select('product.id', 'id')
      .addSelect('product.codigo', 'codigo')
      .addSelect('product.descricao', 'descricao')
      .addSelect('product.unidade_comercial', 'unidade')
      .addSelect('product.codigo_barras', 'ean')
      .addSelect('product.dun', 'dun')
      .getRawMany<ProdutoCadastro & { id: string }>();
    return new Map(cadastro.map(({ id, ...produto }) => [id, produto]));
  }

  /**
   * Compras por fornecedor: usa só o cabeçalho (valor total da nota), então conta
   * também as notas que ainda não têm XML completo.
   */
  private async comprasFornecedor(request: IRequest): Promise<ReportResponse> {
    const base = this.comprasBase(request);

    const totals = await base
      .clone()
      .select('COUNT(DISTINCT doc.emitente_cnpj)::int', 'fornecedores')
      .addSelect('COUNT(*)::int', 'notas')
      .addSelect(soma('doc.valor_total'), 'valorTotal')
      .getRawOne<Record<string, string | number>>();

    const fornecedores = await base
      .clone()
      .select('MAX(doc.emitente_nome)', 'fornecedor')
      .addSelect('doc.emitente_cnpj', 'cnpj')
      .addSelect('MAX(doc.emitente_uf)', 'uf')
      .addSelect('COUNT(*)::int', 'notas')
      .addSelect(soma('doc.valor_total'), 'valorTotal')
      .addSelect(dataBr('MAX(doc.dh_emissao)'), 'ultimaCompra')
      .groupBy('doc.emitente_cnpj')
      .orderBy('SUM(doc.valor_total)', 'DESC')
      .getRawMany<Record<string, string | number | null>>();

    const totalGeral = Number(totals?.valorTotal ?? 0);
    const rows = fornecedores.map((row, index) => ({
      posicao: index + 1,
      ...row,
      participacao:
        totalGeral > 0 ? ((Number(row.valorTotal ?? 0) / totalGeral) * 100).toFixed(2) : '0.00',
    }));

    return this.response(request, totals ?? {}, rows);
  }

  private async faturamento(request: IRequest): Promise<ReportResponse> {
    const base = appDataSource
      .createQueryBuilder()
      .from('nfes', 'nfe')
      .where('nfe.company_id = :companyId', { companyId: request.companyId })
      .andWhere('nfe.status = :status', { status: DocumentStatus.AUTHORIZED })
      .andWhere('nfe.dh_emissao BETWEEN :from AND :to', {
        from: request.from,
        to: request.to,
      });

    const totals = await base
      .clone()
      .select('COUNT(*)::int', 'documentos')
      .addSelect('COALESCE(SUM(nfe.valor_total), 0)::text', 'valorTotal')
      .addSelect('COALESCE(SUM(nfe.valor_produtos), 0)::text', 'valorProdutos')
      .getRawOne<Record<string, string | number>>();

    const porCliente = await base
      .clone()
      .leftJoin('customers', 'customer', 'customer.id = nfe.customer_id')
      .select("COALESCE(customer.nome_razao, 'Sem cliente vinculado')", 'grupo')
      .addSelect('COUNT(*)::int', 'documentos')
      .addSelect('COALESCE(SUM(nfe.valor_total), 0)::text', 'valorTotal')
      .groupBy('grupo')
      .orderBy('COALESCE(SUM(nfe.valor_total), 0)', 'DESC')
      .limit(50)
      .getRawMany<Record<string, string | number | null>>();

    const porCfop = await appDataSource
      .createQueryBuilder()
      .from('nfe_items', 'item')
      .innerJoin('nfes', 'nfe', 'nfe.id = item.nfe_id')
      .where('nfe.company_id = :companyId', { companyId: request.companyId })
      .andWhere('nfe.status = :status', { status: DocumentStatus.AUTHORIZED })
      .andWhere('nfe.dh_emissao BETWEEN :from AND :to', {
        from: request.from,
        to: request.to,
      })
      .select('item.cfop', 'grupo')
      .addSelect('COUNT(DISTINCT nfe.id)::int', 'documentos')
      .addSelect('COALESCE(SUM(item.valor_total), 0)::text', 'valorTotal')
      .groupBy('item.cfop')
      .orderBy('COALESCE(SUM(item.valor_total), 0)', 'DESC')
      .limit(50)
      .getRawMany<Record<string, string | number | null>>();

    return this.response(request, totals ?? {}, [
      ...porCliente.map((row) => ({ dimensao: 'cliente', ...row })),
      ...porCfop.map((row) => ({ dimensao: 'cfop', ...row })),
    ]);
  }

  private async apuracao(request: IRequest): Promise<ReportResponse> {
    const totals = await appDataSource
      .createQueryBuilder()
      .from('nfes', 'nfe')
      .where('nfe.company_id = :companyId', { companyId: request.companyId })
      .andWhere('nfe.status = :status', { status: DocumentStatus.AUTHORIZED })
      .andWhere('nfe.dh_emissao BETWEEN :from AND :to', {
        from: request.from,
        to: request.to,
      })
      .select('COUNT(*)::int', 'documentos')
      .addSelect('COALESCE(SUM(nfe.base_icms), 0)::text', 'baseIcms')
      .addSelect('COALESCE(SUM(nfe.valor_icms), 0)::text', 'valorIcms')
      .addSelect('COALESCE(SUM(nfe.valor_icms_st), 0)::text', 'valorIcmsSt')
      .addSelect('COALESCE(SUM(nfe.valor_ipi), 0)::text', 'valorIpi')
      .addSelect('COALESCE(SUM(nfe.valor_pis), 0)::text', 'valorPis')
      .addSelect('COALESCE(SUM(nfe.valor_cofins), 0)::text', 'valorCofins')
      .addSelect('COALESCE(SUM(nfe.valor_ibs), 0)::text', 'valorIbs')
      .addSelect('COALESCE(SUM(nfe.valor_cbs), 0)::text', 'valorCbs')
      .addSelect('COALESCE(SUM(nfe.valor_is), 0)::text', 'valorIs')
      .getRawOne<Record<string, string | number>>();

    const rows = Object.entries(totals ?? {})
      .filter(([key]) => key !== 'documentos')
      .map(([tributo, valor]) => ({ tributo, valor }));

    return this.response(request, totals ?? {}, rows);
  }

  private async entradas(request: IRequest): Promise<ReportResponse> {
    const base = appDataSource
      .createQueryBuilder()
      .from('received_documents', 'doc')
      .where('doc.company_id = :companyId', { companyId: request.companyId })
      .andWhere('doc.dh_emissao BETWEEN :from AND :to', {
        from: request.from,
        to: request.to,
      });

    const totals = await base
      .clone()
      .select('COUNT(*)::int', 'documentos')
      .addSelect('COALESCE(SUM(doc.valor_total), 0)::text', 'valorTotal')
      .addSelect(
        `COUNT(*) FILTER (WHERE doc.status = '${ReceivedDocumentStatus.PENDENTE}')::int`,
        'pendentes',
      )
      .getRawOne<Record<string, string | number>>();

    const rows = await base
      .clone()
      .select('doc.emitente_cnpj', 'emitenteCnpj')
      .addSelect('doc.emitente_nome', 'emitenteNome')
      .addSelect('doc.status', 'status')
      .addSelect('COUNT(*)::int', 'documentos')
      .addSelect('COALESCE(SUM(doc.valor_total), 0)::text', 'valorTotal')
      .groupBy('doc.emitente_cnpj')
      .addGroupBy('doc.emitente_nome')
      .addGroupBy('doc.status')
      .orderBy('COALESCE(SUM(doc.valor_total), 0)', 'DESC')
      .limit(100)
      .getRawMany<Record<string, string | number | null>>();

    return this.response(request, totals ?? {}, rows);
  }

  private async rankings(request: IRequest): Promise<ReportResponse> {
    const produtos = await appDataSource
      .createQueryBuilder()
      .from('nfe_items', 'item')
      .innerJoin('nfes', 'nfe', 'nfe.id = item.nfe_id')
      .where('nfe.company_id = :companyId', { companyId: request.companyId })
      .andWhere('nfe.status = :status', { status: DocumentStatus.AUTHORIZED })
      .andWhere('nfe.dh_emissao BETWEEN :from AND :to', {
        from: request.from,
        to: request.to,
      })
      .select('item.codigo', 'codigo')
      .addSelect('item.descricao', 'descricao')
      .addSelect('COALESCE(SUM(item.quantidade_comercial), 0)::text', 'quantidade')
      .addSelect('COALESCE(SUM(item.valor_total), 0)::text', 'valorTotal')
      .groupBy('item.codigo')
      .addGroupBy('item.descricao')
      .orderBy('COALESCE(SUM(item.valor_total), 0)', 'DESC')
      .limit(20)
      .getRawMany<Record<string, string | number | null>>();

    const clientes = await appDataSource
      .createQueryBuilder()
      .from('nfes', 'nfe')
      .leftJoin('customers', 'customer', 'customer.id = nfe.customer_id')
      .where('nfe.company_id = :companyId', { companyId: request.companyId })
      .andWhere('nfe.status = :status', { status: DocumentStatus.AUTHORIZED })
      .andWhere('nfe.dh_emissao BETWEEN :from AND :to', {
        from: request.from,
        to: request.to,
      })
      .select("COALESCE(customer.nome_razao, 'Sem cliente vinculado')", 'cliente')
      .addSelect('COUNT(*)::int', 'documentos')
      .addSelect('COALESCE(SUM(nfe.valor_total), 0)::text', 'valorTotal')
      .groupBy('cliente')
      .orderBy('COALESCE(SUM(nfe.valor_total), 0)', 'DESC')
      .limit(20)
      .getRawMany<Record<string, string | number | null>>();

    const totalProdutos = produtos.reduce((acc, row) => acc + Number(row.valorTotal ?? 0), 0);
    const rows = [
      ...produtos.map((row, index) => ({
        dimensao: 'produto',
        posicao: index + 1,
        participacao:
          totalProdutos > 0 ? ((Number(row.valorTotal) / totalProdutos) * 100).toFixed(2) : '0.00',
        ...row,
      })),
      ...clientes.map((row, index) => ({ dimensao: 'cliente', posicao: index + 1, ...row })),
    ];

    return this.response(request, { produtos: produtos.length, clientes: clientes.length }, rows);
  }

  private response(
    request: IRequest,
    totals: Record<string, string | number>,
    rows: Array<Record<string, string | number | null>>,
  ): ReportResponse {
    return {
      type: request.type,
      from: request.from.toISOString(),
      to: request.to.toISOString(),
      totals,
      rows,
    };
  }
}

function assertNever(value: never): never {
  throw new Error(`Relatório não suportado: ${String(value)}`);
}
