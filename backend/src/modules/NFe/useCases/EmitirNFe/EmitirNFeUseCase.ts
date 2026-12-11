import { inject, injectable } from 'tsyringe';

import { AuditService } from '@modules/Auditoria/AuditService';
import { ICfopRepository } from '@modules/Cfop/repositories/ICfopRepository';
import { AmbienteSefaz, CodigoRegimeTributario } from '@modules/Companies/infra/typeorm/entities/Company';
import { ICompanyRepository } from '@modules/Companies/repositories/ICompanyRepository';
import { ICustomerRepository } from '@modules/Customers/repositories/ICustomerRepository';
import { NotificationService } from '@modules/Notifications/NotificationService';
import { IProductRepository } from '@modules/Products/repositories/IProductRepository';
import { IProductTaxRuleRepository } from '@modules/Products/repositories/IProductTaxRuleRepository';
import { SefazHealthState } from '@modules/SefazHealth/domain/sefaz-health-enums';
import { SefazHealthMonitorService } from '@modules/SefazHealth/SefazHealthMonitorService';
import { AjustesTributariosItem, ContextoCalculo } from '@modules/TaxEngine/domain/ContextoCalculo';
import { aplicarOverrideIcms } from '@modules/TaxEngine/domain/override-icms';
import { ResultadoCalculoItem } from '@modules/TaxEngine/domain/ResultadoCalculo';
import { MotorTributario } from '@modules/TaxEngine/MotorTributario';
import { CertificateAccessor } from '@shared/container/providers/CertificateVault/CertificateAccessor';
import { BusinessRuleError, IntegrationError, NotFoundError } from '@shared/errors';
import { logger } from '@shared/logger';
import { IndicadorIntermediador, IndicadorPresenca } from '@shared/types/fiscal-enums';
import { isValidGtin } from '@shared/utils/document-validators';

import { buildNfeProcXml } from '../../domain/authorized-xml';
import { ChaveAcesso } from '../../domain/ChaveAcesso';
import {
  DocumentStatus,
  FinalidadeNFe,
  FORMA_EMISSAO_CODIGO,
  FormaEmissao,
  TipoOperacao,
} from '../../domain/nfe-enums';
import { NFeDocument, NFeItem as NFeItemDoc } from '../../domain/NFeDocument';
import { NFeXmlBuilder } from '../../domain/NFeXmlBuilder';
import { SefazEndpoints } from '../../infra/sefaz/SefazEndpoints';
import { SefazSoapClient } from '../../infra/sefaz/SefazSoapClient';
import { NFeSigner } from '../../infra/signing/NFeSigner';
import { NFe } from '../../infra/typeorm/entities/NFe';
import { NFeSchemaValidator } from '../../infra/validation/NFeSchemaValidator';
import { INFeRepository } from '../../repositories/INFeRepository';
import { INumberingSeriesRepository } from '../../repositories/INumberingSeriesRepository';

// Mantido exportado daqui por compatibilidade (PreviewDanfe e testes importam deste módulo).
export { aplicarOverrideIcms };

/**
 * Use case central da Fase 1a — emite uma NF-e modelo 55 fim-a-fim.
 *
 * Fluxo:
 *  1. Idempotência — se já existe NFe com a mesma `idempotencyKey`, retorna ela.
 *  2. Carrega empresa, cliente, produtos + regras tributárias vigentes.
 *  3. Chama MotorTributario para calcular todos os tributos por item + totais (antes do
 *     número, para que erro de configuração não consuma numeração).
 *  4. Reserva número de forma atômica via NumberingSeries (lock pessimista).
 *  5. Compõe ChaveAcesso (44 dígitos + DV mod11).
 *  6. Persiste NFe agregada (cabeçalho + items + pagamentos) com status PENDING.
 *  7. Compõe XML via NFeXmlBuilder.
 *  8. Assina via NFeSigner (xml-crypto + C14N + RSA-SHA256, round-trip incluído).
 *  9. Transmite via SefazSoapClient.
 * 10. Atualiza NFe com status final (AUTHORIZED/REJECTED), protocolo, xmlAutorizado.
 * 11. AuditService.record + NotificationService em caso de rejeição.
 *
 * Pontos de não-determinismo cobertos:
 *  - Falha de transmissão (timeout, 5xx): NFe fica em PROCESSING. Worker de reconciliação
 *    (TSK-112, fora desta entrega) consulta a SEFAZ por protocolo e atualiza depois.
 *  - Concorrência na reserva de número: lock pessimista impede números duplicados.
 *  - Cliente repetindo a emissão (refresh do navegador): idempotência por chave evita
 *    consumir 2 números para a mesma intenção.
 */
@injectable()
export class EmitirNFeUseCase {
  constructor(
    @inject('NFeRepository')
    private readonly nfeRepository: INFeRepository,

    @inject('NumberingSeriesRepository')
    private readonly numberingRepository: INumberingSeriesRepository,

    @inject('CompanyRepository')
    private readonly companyRepository: ICompanyRepository,

    @inject('CustomerRepository')
    private readonly customerRepository: ICustomerRepository,

    @inject('ProductRepository')
    private readonly productRepository: IProductRepository,

    @inject('ProductTaxRuleRepository')
    private readonly taxRuleRepository: IProductTaxRuleRepository,

    @inject(MotorTributario)
    private readonly motorTributario: MotorTributario,

    @inject(NFeSigner)
    private readonly signer: NFeSigner,

    @inject(NFeSchemaValidator)
    private readonly schemaValidator: NFeSchemaValidator,

    @inject(SefazSoapClient)
    private readonly soap: SefazSoapClient,

    @inject(CertificateAccessor)
    private readonly certAccessor: CertificateAccessor,

    @inject(AuditService)
    private readonly audit: AuditService,

    @inject(NotificationService)
    private readonly notifications: NotificationService,

    @inject(SefazHealthMonitorService)
    private readonly sefazHealth: SefazHealthMonitorService,

    @inject('CfopRepository')
    private readonly cfopRepository: ICfopRepository,
  ) {}

  async execute(request: EmitirNFeRequest): Promise<EmitirNFeResponse> {
    // 1) Idempotência
    const existing = await this.nfeRepository.findByIdempotencyKey(request.idempotencyKey);
    if (existing) {
      return { nfe: existing, alreadyEmitted: true };
    }

    // 2) Carrega entidades referenciadas
    const company = await this.companyRepository.findById(request.companyId);
    if (!company) throw new NotFoundError('Empresa não encontrada');
    const customer = await this.customerRepository.findById(request.companyId, request.customerId);
    if (!customer) throw new NotFoundError('Cliente não encontrado');

    // Anexa ponto de referência e observações do cliente às informações complementares —
    // fluem para o XML (infCpl) e para o quadro "Dados Adicionais" da DANFE. Feito aqui, antes
    // de persistir/serializar, para que tanto a entidade quanto o buildNfeDocument peguem o valor.
    request.infCpl = appendCustomerInfoToInfCpl(request.infCpl, customer);

    // 2a) Ajusta CFOPs conforme operação interestadual antes de validar. Se o produto tem
    //     CFOP padrão de saída 5102 e o cliente é de outra UF, o sistema troca para 6102
    //     automaticamente. Idem entradas 1↔2.
    const operacaoInterestadualPre = customer.uf !== company.uf;
    const tipoOpReq = request.tipoOperacao ?? TipoOperacao.SAIDA;
    for (const item of request.itens) {
      item.cfop = ajustarCfopOperacao(item.cfop, operacaoInterestadualPre, tipoOpReq);
    }

    // 2b) Valida CFOPs antes de qualquer side-effect (consumo de número, cálculo, etc.).
    //     Catálogo de CFOPs é populado pelo seed — códigos desconhecidos derrubam a emissão
    //     cedo, com mensagem clara para o faturista corrigir antes de tentar de novo.
    await this.validarCfops(request);

    // 2b) Valida coerência da finalidade × NF-e referenciada. SEFAZ rejeita (cStat 526)
    //     quando finalidade é COMPLEMENTAR/AJUSTE/DEVOLUCAO sem grupo NFref.
    this.validarNfeReferenciadas(request);

    const dhEmissao = request.dhEmissao ?? new Date();
    const ano = dhEmissao.getUTCFullYear();
    const mes = dhEmissao.getUTCMonth() + 1;

    // 3) Motor tributário — calcula tributos por item. Roda ANTES de reservar o número:
    //    erro de configuração barrado aqui não pode consumir número (viraria inutilização).
    const itensCtx = [];
    // Coleta problemas de configuração tributária dos produtos para avisar de uma vez,
    // ANTES de assinar/transmitir — evita descobrir um a um via rejeição da SEFAZ.
    const errosTributacao: string[] = [];
    for (const item of request.itens) {
      const product = await this.productRepository.findById(company.id, item.productId);
      if (!product) throw new NotFoundError(`Produto ${item.productId} não encontrado`);
      const taxRuleVigente = await this.taxRuleRepository.findActiveAt(item.productId, dhEmissao);
      if (!taxRuleVigente) {
        throw new BusinessRuleError(
          `Produto ${product.codigo} sem regra tributária vigente em ${dhEmissao.toISOString()}`,
          'NO_ACTIVE_TAX_RULE',
        );
      }
      // Override de CST/CSOSN do ICMS informado na nota (faturista ajustou o código fiscal
      // do item). Aplicado ANTES do motor para que valores e código fiquem coerentes.
      const taxRule = aplicarOverrideIcms(taxRuleVigente, item, company.crt, product.codigo);
      // Valida a regra EFETIVA (já com o override) contra os erros de configuração comuns.
      errosTributacao.push(...validarTributacaoItem(taxRule, company.crt, product.codigo));
      // GTIN vindo de importação legada não passou pelo validador do cadastro — a SEFAZ
      // rejeita a nota inteira por DV errado, então barramos aqui com mensagem clara.
      if (product.codigoBarras && !isValidGtin(product.codigoBarras)) {
        errosTributacao.push(
          `Produto ${product.codigo}: GTIN/EAN "${product.codigoBarras}" inválido — ` +
            'corrija ou remova o código de barras no cadastro do produto.',
        );
      }
      itensCtx.push({
        itemId: `item-${item.numeroItem}`,
        productId: product.id,
        ncm: product.ncm,
        cest: product.cest,
        origem: product.origem,
        quantidade: item.quantidade,
        valorUnitario: item.valorUnitario,
        valorDesconto: item.valorDesconto,
        valorFrete: item.valorFrete,
        valorSeguro: item.valorSeguro,
        valorOutros: item.valorOutros,
        cfop: item.cfop,
        taxRule,
        ajustes: item.ajustes,
        // Mantém referência para a persistência depois.
        __sourceItem: { ...item, product, taxRule },
      });
    }

    if (errosTributacao.length > 0) {
      throw new BusinessRuleError(errosTributacao.join(' · '), 'INVALID_PRODUCT_TAX_CONFIG');
    }

    const contexto: ContextoCalculo = {
      dataOperacao: dhEmissao,
      empresa: {
        companyId: company.id,
        crt: company.crt,
        uf: company.uf,
        flags: {
          usaIcms: company.usaIcms,
          usaIcmsSt: company.usaIcmsSt,
          usaIpi: company.usaIpi,
          usaDifal: company.usaDifal,
          usaFcp: company.usaFcp,
          usaIcmsDesonerado: company.usaIcmsDesonerado,
        },
      },
      destinatario: {
        uf: customer.uf,
        consumidorFinal: customer.consumidorFinal,
        indicadorIE: customer.indicadorIE,
        crt: customer.crtDestinatario ?? null,
        suframa: customer.suframa,
        codigoPais: customer.codigoPais ?? '1058',
      },
      // Cast porque enriquecemos com __sourceItem.
      itens: itensCtx as unknown as ContextoCalculo['itens'],
    };
    const calculo = await this.motorTributario.calcular(contexto);

    const errosSt = itensCtx.flatMap((it, idx) =>
      validarStCalculada(
        it.taxRule,
        calculo.itens[idx],
        it.__sourceItem.product.codigo,
        it.ncm,
        customer.uf,
      ),
    );
    if (errosSt.length > 0) {
      throw new BusinessRuleError(errosSt.join(' · '), 'INVALID_PRODUCT_TAX_CONFIG');
    }

    // Textos legais que dependem do cálculo (crédito do Simples, Lei 12.741) vão para o
    // infCpl ANTES de persistir/serializar — entidade, XML e DANFE saem iguais.
    request.infCpl = appendInfoTributariaToInfCpl(request.infCpl, calculo, company.crt);

    // 4) Reserva número de forma atômica. Se o faturista informou um número
    // explicito no payload (`request.numero`), tentamos honrar -- usado em
    // re-alinhamento com talao fisico ou ao preencher buracos de escrituracao.
    // Senao, alocamos o proximo automaticamente.
    //
    // ATENCAO ao "reuso": se ja existe NFe nesse (modelo, serie, numero) MAS
    // em status que NAO consumiu numero fiscal (REJECTED/PENDING/DRAFT — nunca
    // chegou a virar nota valida na SEFAZ), descartamos a antiga e liberamos o
    // slot. Status AUTHORIZED/PROCESSING/CANCELLED/DENIED consomem oficialmente
    // (precisam de Inutilizacao para reuso) — nesses, mantemos o erro.
    await this.numberingRepository.ensureSeries(company.id, '55', request.serie);
    let slotReleased = false;
    if (request.numero) {
      const existing = await this.nfeRepository.findByScope(
        company.id,
        '55',
        request.serie,
        request.numero,
      );
      const REUSABLE_STATUSES = ['REJECTED', 'PENDING', 'SUBMITTED', 'DRAFT', 'ERROR'];
      if (existing && REUSABLE_STATUSES.includes(existing.status)) {
        // NFe rejeitada/pendente no mesmo slot — descarta pra reusar a numeracao.
        await this.nfeRepository.hardDelete(existing.id);
        slotReleased = true;
      } else if (!existing) {
        // Slot vago. Pode estar vago porque (a) numero >= proximoNumero (caso normal),
        // ou (b) NFe anterior foi excluida via DELETE /nfe/:id (numero < proximoNumero).
        // No caso (b), `allocateSpecificNumber` rejeitaria com NUMBERING_SERIES_NUMBER_USED
        // porque a serie ja avancou. Detectamos via peek e pulamos o allocate.
        const peek = await this.numberingRepository.peekProximoNumero(
          company.id,
          '55',
          request.serie,
        );
        if (BigInt(request.numero) < BigInt(peek)) {
          slotReleased = true;
        }
      }
    }
    // Quando o slot foi liberado (NFe rejeitada/pendente descartada), evitamos
    // `allocateSpecificNumber` porque ele bloqueia numeros abaixo do proximoNumero
    // — o que e correto pro caso geral, mas conflita com reuso de slot livre.
    // O INSERT subsequente respeita a unique constraint do banco; se houver race,
    // a constraint pega.
    const allocated = slotReleased
      ? { numero: request.numero!, serie: request.serie, modelo: '55' }
      : request.numero
        ? await this.numberingRepository.allocateSpecificNumber(
            company.id,
            '55',
            request.serie,
            request.numero,
          )
        : await this.numberingRepository.allocateNumber(company.id, '55', request.serie);

    // 4a) EP-06c — decide forma de emissão consultando o monitor de saúde SEFAZ.
    //     Quando a autorizadora normal está DOWN e a SVC está UP/DEGRADED, roteamos para
    //     SVC e marcamos `formaEmissao = CONTINGENCIA_SVC_AN/RS`. `tpEmis` na chave
    //     precisa refletir essa decisão antes da composição.
    const formaEmissao = await this.decideFormaEmissao(company.uf, company.ambienteSefaz);

    // 5) Compõe ChaveAcesso
    const codigoNumerico = ChaveAcesso.generateCodigoNumerico();
    const chave = ChaveAcesso.build({
      ufEmitente: company.uf,
      anoEmissao: ano,
      mesEmissao: mes,
      cnpjEmitente: company.cnpj,
      modelo: '55',
      serie: allocated.serie,
      numero: Number(allocated.numero),
      tipoEmissao: Number(FORMA_EMISSAO_CODIGO[formaEmissao]),
      codigoNumerico,
    });

    // 6) Persiste NFe + items + pagamentos com status PENDING (sem XML ainda)
    const operacaoInterestadual = customer.uf !== company.uf;
    const ufDestino = operacaoInterestadual ? customer.uf : null;
    const t = calculo.totais;

    // Composição NFeDocument (para o builder) — separa o que vai no XML do que persistimos.
    const nfeDoc = this.buildNfeDocument(
      chave.value,
      codigoNumerico,
      dhEmissao,
      company,
      customer,
      request,
      calculo,
      itensCtx,
      formaEmissao,
    );
    const xmlUnsigned = new NFeXmlBuilder().build(nfeDoc);

    const persisted = await this.nfeRepository.createAggregate(
      {
        companyId: company.id,
        customerId: customer.id,
        idempotencyKey: request.idempotencyKey,
        modelo: '55',
        serie: allocated.serie,
        numero: allocated.numero,
        chaveAcesso: chave.value,
        dhEmissao,
        dhSaiEnt: request.dhSaiEnt ?? null,
        tipoOperacao: request.tipoOperacao ?? TipoOperacao.SAIDA,
        finalidade: request.finalidade ?? FinalidadeNFe.NORMAL,
        formaEmissao,
        ambiente: company.ambienteSefaz,
        naturezaOperacao: request.naturezaOperacao,
        status: DocumentStatus.PENDING,
        valorProdutos: t.valorProdutos,
        valorFrete: t.valorFrete,
        valorSeguro: t.valorSeguro,
        valorDesconto: t.valorDesconto,
        valorOutros: t.valorOutros,
        valorTotal: t.valorTotal,
        baseIcms: t.baseIcms,
        valorIcms: t.valorIcms,
        valorIcmsDeson: t.valorIcmsDeson,
        baseIcmsST: t.baseIcmsST,
        valorIcmsST: t.valorIcmsST,
        valorFCP: t.valorFCP,
        valorFCPST: '0',
        valorFCPSTRet: '0',
        valorICMSUFDest: t.valorICMSUFDest,
        valorICMSUFRemet: t.valorICMSUFRemet,
        valorFCPUFDest: t.valorFCPUFDest,
        valorIpi: t.valorIpi,
        valorPis: t.valorPis,
        valorCofins: t.valorCofins,
        valorII: '0',
        valorTotTrib: t.valorTotTrib,
        baseIbsCbs: t.baseIbsCbs,
        valorIbs: t.valorIbs,
        valorCbs: t.valorCbs,
        valorIs: t.valorIs,
        operacaoInterestadual,
        ufDestino,
        infCpl: request.infCpl ?? null,
        infAdFisco: request.infAdFisco ?? null,
        createdBy: request.userId ?? null,
      },
      itensCtx.map((it, idx) => {
        const r = calculo.itens[idx];
        const src = (it as unknown as { __sourceItem: typeof request.itens[number] & { product: { codigo: string; descricao: string; ncm: string; cest?: string | null; origem: number }; taxRule: { cstIcms?: string | null; csosnIcms?: string | null; cstIcmsSt?: string | null; cstIpi?: string | null; cstPis?: string | null; cstCofins?: string | null; }; }; }).__sourceItem;
        const tr = src.taxRule;
        return {
          numeroItem: src.numeroItem,
          codigo: src.product.codigo,
          descricao: src.descricao ?? src.product.descricao,
          ncm: src.product.ncm,
          cest: src.product.cest ?? null,
          cfop: src.cfop,
          unidadeComercial: src.unidadeComercial,
          quantidadeComercial: src.quantidade,
          valorUnitario: src.valorUnitario,
          valorTotal: r.valorTotal,
          valorDesconto: src.valorDesconto ?? '0',
          valorFrete: src.valorFrete ?? '0',
          valorSeguro: src.valorSeguro ?? '0',
          valorOutros: src.valorOutros ?? '0',
          productId: src.productId,
          // O DANFE compõe o CST exibido como origem + CST/CSOSN a partir deste campo.
          origemMercadoria: src.product.origem,
          // tributos — CSTs vêm da regra tributária vigente; valores do MotorTributario.
          cstIcms: tr.cstIcms ?? null,
          csosnIcms: tr.csosnIcms ?? null,
          baseIcms: r.baseIcms ?? null,
          aliqIcms: r.aliqIcms ?? null,
          valorIcms: r.valorIcms ?? null,
          motDesICMS: r.motDesICMS ?? null,
          valorIcmsDeson: r.valorIcmsDeson ?? null,
          cstIcmsSt: tr.cstIcmsSt ?? null,
          baseIcmsST: r.baseIcmsST ?? null,
          aliqIcmsST: r.aliqIcmsST ?? null,
          valorIcmsST: r.valorIcmsST ?? null,
          pMVAST: r.pMVAST ?? null,
          modBCST: r.modBCST ?? null,
          baseFCP: r.baseFCP ?? null,
          pFCP: r.pFCP ?? null,
          valorFCP: r.valorFCP ?? null,
          baseICMSUFDest: r.baseICMSUFDest ?? null,
          pICMSUFDest: r.pICMSUFDest ?? null,
          pICMSInter: r.pICMSInter ?? null,
          valorICMSUFDest: r.valorICMSUFDest ?? null,
          valorICMSUFRemet: r.valorICMSUFRemet ?? null,
          baseFCPUFDest: r.baseFCPUFDest ?? null,
          pFCPUFDest: r.pFCPUFDest ?? null,
          valorFCPUFDest: r.valorFCPUFDest ?? null,
          cstIpi: tr.cstIpi ?? null,
          baseIpi: r.baseIpi ?? null,
          aliqIpi: r.aliqIpi ?? null,
          valorIpi: r.valorIpi ?? null,
          cstPis: tr.cstPis ?? null,
          basePis: r.basePis ?? null,
          aliqPis: r.aliqPis ?? null,
          valorPis: r.valorPis ?? null,
          cstCofins: tr.cstCofins ?? null,
          baseCofins: r.baseCofins ?? null,
          aliqCofins: r.aliqCofins ?? null,
          valorCofins: r.valorCofins ?? null,
          cstIbsCbs: r.cstIbsCbs ?? null,
          cClassTrib: r.cClassTrib ?? null,
          baseIbsCbs: r.baseIbsCbs ?? null,
          aliqIbs: r.aliqIbs ?? null,
          valorIbs: r.valorIbs ?? null,
          aliqCbs: r.aliqCbs ?? null,
          valorCbs: r.valorCbs ?? null,
        };
      }),
      request.pagamentos.map((p) => ({ meio: p.meio, valor: p.valor, bandeira: p.bandeira })),
    );

    // 7-9) Assina e transmite (caminho síncrono nesta versão)
    let finalNFe = persisted;
    let transmissionError: string | null = null;
    const signed: { xml: string | null } = { xml: null };
    const contingenciaSvc =
      formaEmissao === FormaEmissao.CONTINGENCIA_SVC_AN ||
      formaEmissao === FormaEmissao.CONTINGENCIA_SVC_RS;
    if (request.certificateVaultRef && request.transmitirImediatamente !== false) {
      try {
        finalNFe = await this.signAndTransmit(
          persisted,
          xmlUnsigned,
          chave.value,
          request,
          contingenciaSvc,
          signed,
        );
      } catch (err) {
        // Falha na transmissão deixa a NFe em PROCESSING; o worker de reconciliação
        // (TSK-112, próxima sessão) consultará por protocolo. Logamos como warning,
        // não como erro porque o caller PODE escolher reemitir.
        logger.warn({ err, nfeId: persisted.id }, 'Falha ao transmitir; NFe em PROCESSING');
        transmissionError = err instanceof Error ? err.message : String(err);
        finalNFe = await this.nfeRepository.update(persisted.id, {
          status: DocumentStatus.PROCESSING,
          // Assinado quando a falha foi na transmissão; sem assinatura só se nem assinou.
          xmlAssinado: signed.xml ?? xmlUnsigned,
          // Grava a mensagem no xMotivo pra UI mostrar o motivo da falha. Truncamos
          // pra coluna varchar(300); detalhes completos ficam nos logs estruturados.
          xMotivo: transmissionError.slice(0, 300),
        });
        if (err instanceof IntegrationError) {
          await this.notifications.warn({
            companyId: company.id,
            userId: request.userId ?? null,
            category: 'nfe.emission.processing',
            title: `NF-e ${allocated.numero} em processamento`,
            message: `Falha transitória na transmissão. ${err.message}`,
            link: `/fiscal/nfe/${persisted.id}`,
          });
        }
      }
    } else {
      // Sem certificateVaultRef: persiste como PENDING — fluxo que algumas implementações
      // usam (separar persistência de transmissão para retentativa manual).
      finalNFe = await this.nfeRepository.update(persisted.id, { xmlAssinado: xmlUnsigned });
    }

    await this.audit.record({
      action: 'nfe.emit',
      entityType: 'nfe',
      entityId: finalNFe.id,
      payload: {
        chaveAcesso: chave.value,
        status: finalNFe.status,
        cStat: finalNFe.cStat,
        valorTotal: finalNFe.valorTotal,
        // Trilha dos impostos digitados à mão na conferência (modal "Impostos").
        ...(request.itens.some((it) => it.ajustes && Object.keys(it.ajustes).length > 0)
          ? {
              ajustesTributarios: request.itens
                .filter((it) => it.ajustes && Object.keys(it.ajustes).length > 0)
                .map((it) => ({ numeroItem: it.numeroItem, ajustes: it.ajustes })),
            }
          : {}),
      },
    });

    if (finalNFe.status === DocumentStatus.REJECTED) {
      await this.notifications.error({
        companyId: company.id,
        userId: request.userId ?? null,
        category: 'nfe.rejection',
        title: `NF-e ${allocated.numero} rejeitada`,
        message: `cStat ${finalNFe.cStat}: ${finalNFe.xMotivo}`,
        link: `/fiscal/nfe/${finalNFe.id}`,
      });
    }

    return { nfe: finalNFe, alreadyEmitted: false, transmissionError };
  }

  /**
   * EP-06c — decide entre emissão normal e contingência SVC consultando a tabela de
   * saúde da SEFAZ. Regras:
   *  - Autorizadora normal UP/DEGRADED/UNKNOWN → emissão NORMAL.
   *  - Autorizadora normal DOWN e SVC apropriada UP/DEGRADED/UNKNOWN → contingência SVC.
   *  - Ambas DOWN → BusinessRuleError "ambos canais fora; usar EPEC manualmente".
   *
   * O caller (`POST /nfe`) também pode forçar EPEC criando o evento ANTES de chamar este
   * use case via `POST /nfe/:id/epec` — neste path, a NFe nem chega aqui (entra como
   * EPEC direta). Auto-EPEC seria perigoso (decisão de impacto fiscal); preferimos forçar
   * intervenção humana via banner no front.
   */

  /**
   * Confere se todos os CFOPs informados nos itens existem no catálogo e estão ativos.
   * Também valida coerência semântica: NF-e de SAÍDA exige códigos 5/6/7xxx; de ENTRADA
   * exige 1/2/3xxx. Erro 4xx claro ajuda o faturista a corrigir o item antes da SEFAZ.
   *
   * Performance: typical NF-e tem < 50 itens; loop sequencial é trivial. Caso o volume
   * cresça, trocar por `findByCodigos(unique)` em batch (não implementado pra manter scope).
   */
  private async validarCfops(request: EmitirNFeRequest): Promise<void> {
    const tipoOp = request.tipoOperacao ?? TipoOperacao.SAIDA;
    const prefixosEsperados = tipoOp === TipoOperacao.SAIDA ? ['5', '6', '7'] : ['1', '2', '3'];

    const codigosUnicos = Array.from(new Set(request.itens.map((it) => it.cfop)));
    const erros: string[] = [];

    for (const codigo of codigosUnicos) {
      if (!/^[123567]\d{3}$/.test(codigo)) {
        erros.push(`CFOP "${codigo}" inválido — deve ter 4 dígitos começando com 1/2/3/5/6/7`);
        continue;
      }
      if (!prefixosEsperados.includes(codigo[0])) {
        const labelOp = tipoOp === TipoOperacao.SAIDA ? 'SAÍDA' : 'ENTRADA';
        erros.push(
          `CFOP "${codigo}" incompatível com NF-e de ${labelOp} ` +
            `(esperado iniciar com ${prefixosEsperados.join('/')})`,
        );
        continue;
      }
      const cfop = await this.cfopRepository.findByCodigo(codigo);
      if (!cfop) {
        erros.push(
          `CFOP "${codigo}" não consta no catálogo. ` +
            'Cadastre em Tributação → CFOPs antes de emitir.',
        );
        continue;
      }
      if (!cfop.ativo) {
        erros.push(
          `CFOP "${codigo}" está marcado como INATIVO. ` +
            'Ative-o em Tributação → CFOPs ou escolha outro código.',
        );
      }
    }

    if (erros.length > 0) {
      throw new BusinessRuleError(erros.join(' · '), 'INVALID_CFOP');
    }
  }

  /**
   * Valida o grupo NFref (NF-e referenciadas) coerente com a finalidade.
   *
   * Regra SEFAZ (MOC + rejeições conhecidas):
   *  - DEVOLUCAO (4)    → exige refNFe; sem isso cStat 526.
   *  - COMPLEMENTAR (2) → exige refNFe.
   *  - AJUSTE (3)       → exige refNFe.
   *  - NOTA_CREDITO (5) / NOTA_DEBITO (6) → exige refNFe (Reforma RT 2025.002).
   *  - NORMAL (1)       → não exige; aceita opcional (ex.: referência a uma NF antiga).
   *
   * Também valida que cada chave informada tem DV correto (módulo 11), o que pega 99%
   * dos erros de digitação antes de ir pra SEFAZ.
   */
  private validarNfeReferenciadas(request: EmitirNFeRequest): void {
    const finalidade = request.finalidade ?? FinalidadeNFe.NORMAL;
    const exigeRef = [
      FinalidadeNFe.COMPLEMENTAR,
      FinalidadeNFe.AJUSTE,
      FinalidadeNFe.DEVOLUCAO,
      FinalidadeNFe.NOTA_CREDITO,
      FinalidadeNFe.NOTA_DEBITO,
    ].includes(finalidade);

    const refs = request.nfeReferenciadas ?? [];

    if (exigeRef && refs.length === 0) {
      throw new BusinessRuleError(
        `Finalidade ${finalidade} exige pelo menos uma NF-e referenciada (chave de acesso). ` +
          'Informe o campo "nfeReferenciadas" com a chave de 44 dígitos da nota original.',
        'NFREF_REQUIRED',
      );
    }

    const erros: string[] = [];
    for (const r of refs) {
      const chave = r.chaveAcesso.replace(/\D/g, '');
      if (!/^\d{44}$/.test(chave)) {
        erros.push(`Chave referenciada "${r.chaveAcesso}" inválida — deve ter 44 dígitos`);
        continue;
      }
      if (!ChaveAcesso.validate(chave)) {
        erros.push(
          `Chave referenciada "${chave}" tem dígito verificador inválido (módulo 11)`,
        );
      }
    }
    if (erros.length > 0) {
      throw new BusinessRuleError(erros.join(' · '), 'INVALID_NFREF');
    }
  }

  private async decideFormaEmissao(
    uf: string,
    ambiente: AmbienteSefaz,
  ): Promise<FormaEmissao> {
    const autorizadora = SefazEndpoints.autorizadoraDeUf(uf);
    const normal = await this.sefazHealth.getState(autorizadora, ambiente);
    if (normal.state !== SefazHealthState.DOWN) {
      return FormaEmissao.NORMAL;
    }

    const svc = SefazEndpoints.svcDeUf(uf);
    const svcState = await this.sefazHealth.getState(svc, ambiente);
    if (svcState.state === SefazHealthState.DOWN) {
      throw new BusinessRuleError(
        `SEFAZ ${autorizadora} e ${svc} indisponíveis — emitir via contingência EPEC (POST /nfe/${'{id}'}/epec)`,
        'SEFAZ_AND_SVC_DOWN',
      );
    }

    logger.warn(
      { uf, autorizadora, svc, ambiente },
      'SEFAZ normal em DOWN — emissão roteada para SVC',
    );
    return svc === 'SVC-AN' ? FormaEmissao.CONTINGENCIA_SVC_AN : FormaEmissao.CONTINGENCIA_SVC_RS;
  }

  private async signAndTransmit(
    persisted: NFe,
    xmlUnsigned: string,
    chaveAcesso: string,
    request: EmitirNFeRequest,
    contingenciaSvc: boolean,
    signed: { xml: string | null },
  ): Promise<NFe> {
    // certificateVaultRef no payload é, na prática, o Certificate.id que o frontend
    // recebeu no ListCertificates (o vault_ref real nunca sai do servidor). Aqui
    // o accessor faz a resolução id → vault_ref antes de chamar o cofre.
    const cert = await this.certAccessor.retrieve(persisted.companyId, request.certificateVaultRef!);
    const signedXml = this.signer.sign(xmlUnsigned, cert.content, cert.password, `NFe${chaveAcesso}`);

    // Validação XSD local do XML JÁ ASSINADO (o nfe_v4.00.xsd exige a <Signature>, então
    // só o assinado valida por completo — é também exatamente o que a SEFAZ valida no lote).
    // Em 'block', schema inválido vira rejeição LOCAL sem ir à SEFAZ: o slot de numeração
    // segue reutilizável (REJECTED) e o x_motivo traz o elemento/linha exatos, em vez do
    // cStat 225 genérico. 'warn' apenas loga; 'off' não valida.
    const schemaErrors = this.schemaValidator.validate(signedXml);
    if (schemaErrors.length > 0) {
      const resumo = this.schemaValidator.formatErrors(schemaErrors);
      if (this.schemaValidator.mode === 'block') {
        logger.warn(
          { nfeId: persisted.id, chaveAcesso, schemaErrors },
          'NF-e reprovada na validação XSD local — não transmitida',
        );
        return this.nfeRepository.update(persisted.id, {
          status: DocumentStatus.REJECTED,
          cStat: '225',
          xMotivo: `Validação XSD local: ${resumo}`.slice(0, 300),
          xmlAssinado: signedXml,
        });
      }
      logger.warn(
        { nfeId: persisted.id, chaveAcesso, schemaErrors },
        'NF-e com erros de validação XSD (modo warn) — transmitindo mesmo assim',
      );
    }

    // Envelope nfeAutorizacao4: precisa do <enviNFe> wrapping a <NFe> assinada.
    const enviNFe = [
      '<enviNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">',
      '<idLote>1</idLote>',
      '<indSinc>1</indSinc>', // 1 = processamento síncrono
      signedXml.replace(/^<\?xml[^>]+\?>\s*/, ''), // remove o declaration interno
      '</enviNFe>',
    ].join('');

    // Guarda o XML assinado ANTES de transmitir: se a conexão cair no meio, a SEFAZ pode
    // ter autorizado mesmo assim, e a reconciliação precisa do XML assinado para montar
    // o nfeProc. (Antes, a falha deixava só o XML sem assinatura na nota.)
    await this.nfeRepository.update(persisted.id, { xmlAssinado: signedXml });
    signed.xml = signedXml;

    const company = await this.companyRepository.findById(persisted.companyId);
    if (!company) throw new NotFoundError('Empresa não encontrada (race condition)');

    const result = await this.soap.call({
      companyId: persisted.companyId,
      uf: company.uf,
      ambiente: persisted.ambiente,
      service: 'NFeAutorizacao4',
      bodyXml: enviNFe,
      certificateVaultRef: request.certificateVaultRef!,
      nfeId: persisted.id,
      contingenciaSvc,
    });

    // Interpreta retorno. cStat 100 = autorizada; 110/301/302 = denegada; demais = rejeitada.
    const cStat = result.cStat ?? null;
    const xMotivo = result.xMotivo ?? null;
    const finalStatus = mapCStatToStatus(cStat);

    return this.nfeRepository.update(persisted.id, {
      status: finalStatus,
      cStat,
      xMotivo,
      xmlAssinado: signedXml,
      xmlAutorizado:
        finalStatus === DocumentStatus.AUTHORIZED
          ? buildNfeProcXml(signedXml, result.responseXml) ?? result.responseXml
          : null,
      dhAutorizacao: finalStatus === DocumentStatus.AUTHORIZED ? new Date() : null,
      protocoloAutorizacao: extractProtocolo(result.responseXml),
    });
  }

  /**
   * Compõe o NFeDocument que o NFeXmlBuilder consome. Apartado para deixar o execute()
   * legível — a montagem é mecânica (mapeamento 1:1 entre Customer/Product/itens e o
   * shape do builder).
   */
  private buildNfeDocument(
    chaveAcesso: string,
    codigoNumerico: string,
    dhEmissao: Date,
    company: NonNullable<Awaited<ReturnType<ICompanyRepository['findById']>>>,
    customer: NonNullable<Awaited<ReturnType<ICustomerRepository['findById']>>>,
    request: EmitirNFeRequest,
    calculo: Awaited<ReturnType<MotorTributario['calcular']>>,
    itensCtx: { __sourceItem: EmitirNFeRequest['itens'][number] & { product: { codigo: string; codigoBarras?: string | null; descricao: string; ncm: string; cest?: string | null; origem: number }; descricao?: string; taxRule: { cstIcms?: string | null; csosnIcms?: string | null; cstIcmsSt?: string | null; cstIpi?: string | null; cEnq?: string | null; cstPis?: string | null; cstCofins?: string | null; modBC?: number | null; pRedBC?: string | null; } } }[],
    formaEmissao: FormaEmissao,
  ): NFeDocument {
    const operacaoInterestadual = customer.uf !== company.uf;
    // Simples Nacional (CRT 1/2/4) NÃO destaca IPI na NF-e (recolhido no DAS). Mesmo que um
    // produto tenha CST de IPI cadastrado (ex.: dado herdado de importação legada), suprimimos
    // o grupo IPI para essas empresas — evita rejeição e IPI indevido. Regime Normal respeita
    // o que o produto foi parametrizado.
    const suprimeIpi = company.crt !== CodigoRegimeTributario.REGIME_NORMAL;
    // Só emite vDesc/vFrete/vSeg/vOutro no item quando > 0 (evita zeros no XML).
    const positivo = (v?: string | null): string | undefined =>
      v && Number(v) > 0 ? v : undefined;
    return {
      chaveAcesso,
      identificacao: {
        numero: Number(chaveAcesso.slice(25, 34)),
        serie: request.serie,
        modelo: '55',
        naturezaOperacao: request.naturezaOperacao,
        tipoOperacao: request.tipoOperacao ?? TipoOperacao.SAIDA,
        finalidade: request.finalidade ?? FinalidadeNFe.NORMAL,
        formaEmissao,
        ambiente: company.ambienteSefaz,
        dhEmissao,
        dhSaiEnt: request.dhSaiEnt,
        codigoNumerico,
        idDest: operacaoInterestadual ? 2 : 1,
        // indPres é obrigatório no schema NF-e 4.00. Quando o caller não informa,
        // assumimos OUTROS (9) — categoria "guarda-chuva" aceita pela SEFAZ para
        // operações não-presenciais que não se encaixam em internet/teleatendimento.
        // Faturas vindas do front com canal explícito devem sobrescrever isso futuramente.
        indicadorPresenca: request.indicadorPresenca ?? IndicadorPresenca.OUTROS,
        // indIntermed só faz sentido junto com indPres não-presencial. Sem marketplace
        // de terceiro envolvido, o caller usa SEM_INTERMEDIADOR (0). O builder ignora
        // este campo quando indPres = 0/1.
        indicadorIntermediador:
          request.indicadorIntermediador ?? IndicadorIntermediador.SEM_INTERMEDIADOR,
        nfeReferenciadas: request.nfeReferenciadas?.map((r) => ({
          tipo: 'NFE' as const,
          chaveAcesso: r.chaveAcesso.replace(/\D/g, ''),
        })),
      },
      emitente: {
        cnpj: company.cnpj,
        razaoSocial: company.razaoSocial,
        nomeFantasia: company.nomeFantasia,
        ie: company.ie,
        im: company.im,
        cnae: company.cnae,
        crt: company.crt,
        endereco: {
          logradouro: company.logradouro,
          numero: company.numero,
          complemento: company.complemento ?? null,
          bairro: company.bairro,
          codigoMunicipioIbge: company.codigoMunicipioIbge,
          municipio: company.municipio,
          uf: company.uf,
          cep: company.cep,
        },
      },
      destinatario: {
        tipoPessoa: customer.tipoPessoa,
        cnpjCpf: customer.cnpjCpf,
        nome: customer.nomeRazao,
        ie: customer.ie,
        indicadorIE: customer.indicadorIE,
        email: customer.email,
        suframa: customer.suframa,
        consumidorFinal: customer.consumidorFinal,
        endereco: {
          logradouro: customer.logradouro,
          numero: customer.numero,
          complemento: customer.complemento ?? null,
          bairro: customer.bairro,
          codigoMunicipioIbge: customer.codigoMunicipioIbge,
          municipio: customer.municipio,
          uf: customer.uf,
          cep: customer.cep,
        },
      },
      itens: itensCtx.map<NFeItemDoc>((it, idx) => {
        const r = calculo.itens[idx];
        const src = it.__sourceItem;
        const tr = src.taxRule;
        return {
          numero: src.numeroItem,
          codigo: src.product.codigo,
          // Sem GTIN cadastrado o builder emite "SEM GTIN" em cEAN/cEANTrib.
          ean: src.product.codigoBarras || null,
          descricao: src.descricao ?? src.product.descricao,
          ncm: src.product.ncm,
          cest: src.product.cest ?? null,
          cfop: src.cfop,
          unidadeComercial: src.unidadeComercial,
          quantidadeComercial: src.quantidade,
          valorUnitario: src.valorUnitario,
          valorTotal: r.valorTotal,
          valorDesconto: positivo(src.valorDesconto),
          valorFrete: positivo(src.valorFrete),
          valorSeguro: positivo(src.valorSeguro),
          valorOutros: positivo(src.valorOutros),
          unidadeTributavel: src.unidadeComercial,
          quantidadeTributavel: src.quantidade,
          valorUnitarioTrib: src.valorUnitario,
          // Mesma origem usada pelo motor (alíquota interestadual de 4% para importados).
          origem: src.product.origem,
          cstIcms: tr.cstIcms ?? undefined,
          csosnIcms: tr.csosnIcms ?? undefined,
          modBC: tr.modBC ?? undefined,
          pRedBC: tr.pRedBC ?? undefined,
          baseIcms: r.baseIcms,
          aliqIcms: r.aliqIcms,
          valorIcms: r.valorIcms,
          valorIcmsDeson: r.valorIcmsDeson,
          motDesICMS: r.motDesICMS,
          valorIcmsOp: r.valorIcmsOp,
          pDif: r.pDif,
          valorIcmsDif: r.valorIcmsDif,
          pCredSN: r.pCredSN,
          valorCredSN: r.valorCredSN,
          valorTotTrib: r.valorTotTrib,
          cstIcmsSt: tr.cstIcmsSt ?? undefined,
          baseIcmsST: r.baseIcmsST,
          aliqIcmsST: r.aliqIcmsST,
          valorIcmsST: r.valorIcmsST,
          pMVAST: r.pMVAST,
          pRedBCST: r.pRedBCST,
          modBCST: r.modBCST,
          baseFCP: r.baseFCP,
          pFCP: r.pFCP,
          valorFCP: r.valorFCP,
          baseICMSUFDest: r.baseICMSUFDest,
          pICMSUFDest: r.pICMSUFDest,
          pICMSInter: r.pICMSInter,
          valorICMSUFDest: r.valorICMSUFDest,
          valorICMSUFRemet: r.valorICMSUFRemet,
          baseFCPUFDest: r.baseFCPUFDest,
          pFCPUFDest: r.pFCPUFDest,
          valorFCPUFDest: r.valorFCPUFDest,
          cstIpi: suprimeIpi ? undefined : tr.cstIpi ?? undefined,
          cEnq: suprimeIpi ? undefined : tr.cEnq ?? undefined,
          baseIpi: suprimeIpi ? undefined : r.baseIpi,
          aliqIpi: suprimeIpi ? undefined : r.aliqIpi,
          valorIpi: suprimeIpi ? undefined : r.valorIpi,
          cstPis: tr.cstPis ?? undefined,
          basePis: r.basePis,
          aliqPis: r.aliqPis,
          valorPis: r.valorPis,
          cstCofins: tr.cstCofins ?? undefined,
          baseCofins: r.baseCofins,
          aliqCofins: r.aliqCofins,
          valorCofins: r.valorCofins,
          cstIbsCbs: r.cstIbsCbs,
          cClassTrib: r.cClassTrib,
          baseIbsCbs: r.baseIbsCbs,
          aliqIbs: r.aliqIbs,
          valorIbs: r.valorIbs,
          aliqCbs: r.aliqCbs,
          valorCbs: r.valorCbs,
          cstIs: r.cstIs,
          aliqIs: r.aliqIs,
          valorIs: r.valorIs,
        };
      }),
      totais: {
        valorProdutos: calculo.totais.valorProdutos,
        valorDesconto: calculo.totais.valorDesconto,
        valorFrete: calculo.totais.valorFrete,
        valorSeguro: calculo.totais.valorSeguro,
        valorOutros: calculo.totais.valorOutros,
        valorTotal: calculo.totais.valorTotal,
        // vBC/vBCST do ICMSTot precisam bater com a soma dos itens (cStat 531/533) — antes
        // iam fixos em 0.00 mesmo com itens CST 00/10/20 destacando base.
        baseIcms: calculo.totais.baseIcms,
        valorIcms: calculo.totais.valorIcms,
        valorIcmsDeson: calculo.totais.valorIcmsDeson,
        baseIcmsST: calculo.totais.baseIcmsST,
        valorIcmsST: calculo.totais.valorIcmsST,
        valorFCP: calculo.totais.valorFCP,
        valorFCPST: '0.00',
        valorFCPSTRet: '0.00',
        valorICMSUFDest: calculo.totais.valorICMSUFDest,
        valorICMSUFRemet: calculo.totais.valorICMSUFRemet,
        valorFCPUFDest: calculo.totais.valorFCPUFDest,
        valorIpi: calculo.totais.valorIpi,
        valorPis: calculo.totais.valorPis,
        valorCofins: calculo.totais.valorCofins,
        valorII: '0.00',
        valorTotTrib: calculo.totais.valorTotTrib,
        baseIbsCbs: calculo.totais.baseIbsCbs,
        valorIbs: calculo.totais.valorIbs,
        valorCbs: calculo.totais.valorCbs,
        valorIs: calculo.totais.valorIs,
      },
      transporte: {
        modalidadeFrete: request.modalidadeFrete ?? 9,
        transportadora: request.transporte?.transportadora,
        veiculo: request.transporte?.veiculo,
        volumes: request.transporte?.volumes,
      },
      pagamentos: request.pagamentos.map((p) => ({
        meio: p.meio,
        valor: p.valor,
        bandeira: p.bandeira,
        indPag: p.indPag,
      })),
      informacoesAdicionais: request.infCpl,
      informacoesFisco: request.infAdFisco,
    };
  }
}

// === Tipos do contrato externo do use case ===

export interface EmitirNFeItemInput {
  numeroItem: number;
  productId: string;
  descricao?: string;
  cfop: string;
  unidadeComercial: string;
  quantidade: string;
  valorUnitario: string;
  valorDesconto?: string;
  valorFrete?: string;
  valorSeguro?: string;
  valorOutros?: string;
  /**
   * Override do código de ICMS deste item, ajustado pelo faturista na nota. Conforme o
   * regime da empresa emitente: `csosnIcms` para Simples Nacional (CRT 1/2/4), `cstIcms`
   * para Regime Normal (CRT 3). Quando informado, substitui o valor da regra do produto e
   * o motor recalcula os valores (ver `aplicarOverrideIcms`). Omitido = usa a regra.
   */
  cstIcms?: string;
  csosnIcms?: string;
  /**
   * Base/alíquota de cada tributo conferidas e digitadas pelo faturista (modal "Impostos").
   * O motor recalcula valor = base × alíquota e os totais a partir delas.
   */
  ajustes?: AjustesTributariosItem;
}

export interface EmitirNFePagamentoInput {
  meio: string;
  valor: string;
  bandeira?: string;
  /** Condição de pagamento (tag `indPag`): '0' = à vista, '1' = a prazo. */
  indPag?: '0' | '1';
}

export interface EmitirNFeRequest {
  /** Idempotência: mesmo valor + duas chamadas = mesma NFe. */
  idempotencyKey: string;
  companyId: string;
  customerId: string;
  serie: number;
  /**
   * Número explícito da NF-e (BigInt como string). Quando omitido, o backend aloca
   * automaticamente o próximo da série. Quando informado, valida que não está
   * abaixo do já usado e força esse valor — a sequência seguinte continua a partir dele.
   * Usado pela UI quando o faturista quer alinhar com talão físico/escrituração.
   */
  numero?: string;
  naturezaOperacao: string;
  dhEmissao?: Date;
  dhSaiEnt?: Date;
  tipoOperacao?: TipoOperacao;
  finalidade?: FinalidadeNFe;
  /**
   * Indicador de presença do comprador (tag indPres, obrigatório no schema NF-e 4.00).
   * Quando omitido, o use case assume OUTROS (9). O front pode setar PRESENCIAL,
   * INTERNET etc. conforme o canal de venda real.
   */
  indicadorPresenca?: IndicadorPresenca;
  /**
   * Indicador de intermediador (tag indIntermed, NT 2020.006). Só é emitido quando
   * `indicadorPresenca` é não-presencial — nesses casos, default `SEM_INTERMEDIADOR (0)`.
   * Marketplace passa `MARKETPLACE_TERCEIRO (1)`.
   */
  indicadorIntermediador?: IndicadorIntermediador;
  /**
   * Chaves de acesso (44 dígitos) referenciadas. Obrigatório quando a finalidade
   * é DEVOLUCAO, COMPLEMENTAR ou AJUSTE. Validamos isso no use case antes de transmitir.
   */
  nfeReferenciadas?: Array<{ chaveAcesso: string }>;
  modalidadeFrete?: 0 | 1 | 2 | 3 | 4 | 9;
  /** Transportadora + veículo + volumes — todos opcionais. */
  transporte?: {
    transportadora?: {
      cnpjCpf?: string | null;
      nome?: string | null;
      ie?: string | null;
      endereco?: string | null;
      municipio?: string | null;
      uf?: string | null;
    };
    veiculo?: { placa: string; uf: string; rntc?: string | null };
    volumes?: Array<{
      quantidade?: number;
      especie?: string | null;
      marca?: string | null;
      numeracao?: string | null;
      pesoLiquido?: string | null;
      pesoBruto?: string | null;
    }>;
  };
  itens: EmitirNFeItemInput[];
  pagamentos: EmitirNFePagamentoInput[];
  infCpl?: string;
  infAdFisco?: string;
  /** vaultRef do cert A1. Quando omitido, persiste como PENDING sem transmitir. */
  certificateVaultRef?: string;
  transmitirImediatamente?: boolean;
  userId?: string;
}

export interface EmitirNFeResponse {
  nfe: NFe;
  alreadyEmitted: boolean;
  /**
   * Quando preenchido, indica que houve falha na transmissão SOAP/SEFAZ e a NFe foi
   * deixada em PROCESSING. O frontend usa isso para mostrar uma mensagem clara em vez
   * de fingir sucesso. Em emissão idempotente repetida (`alreadyEmitted=true`) este
   * campo vem `null` — o erro original já foi reportado na chamada anterior.
   */
  transmissionError?: string | null;
}

/** Mapeia cStat da SEFAZ para o nosso DocumentStatus. */
function mapCStatToStatus(cStat: string | null): DocumentStatus {
  if (!cStat) return DocumentStatus.PROCESSING;
  if (cStat === '100') return DocumentStatus.AUTHORIZED;
  if (cStat === '105') return DocumentStatus.PROCESSING;
  if (['110', '205', '301', '302'].includes(cStat)) return DocumentStatus.DENIED;
  return DocumentStatus.REJECTED;
}

/** Extrai número do protocolo de autorização da resposta. Tolerante a XML parcial. */
function extractProtocolo(responseXml: string): string | null {
  const match = responseXml.match(/<nProt>(\d+)<\/nProt>/);
  return match ? match[1] : null;
}

/**
 * Ajusta o primeiro dígito do CFOP conforme a operação:
 *   SAÍDA estadual         → 5xxx
 *   SAÍDA interestadual    → 6xxx
 *   ENTRADA estadual       → 1xxx
 *   ENTRADA interestadual  → 2xxx
 *   Operações com exterior (3xxx/7xxx) ficam intocadas — o caller já passa o código correto.
 *
 * Quando o CFOP recebido não é digitável (formato inválido), devolve como está e a
 * validação posterior (`validarCfops`) rejeita com mensagem clara.
 */
/**
 * Anexa as informações adicionais do cliente (ponto de referência e observações) às
 * informações complementares (infCpl) da NF-e. O complemento do endereço já vai no grupo
 * de endereço (xCpl), então NÃO entra aqui. O resultado aparece no XML (tag infCpl) e no
 * quadro "Dados Adicionais" da DANFE. Retorna undefined quando não há nada a informar.
 */
export function appendCustomerInfoToInfCpl(
  infCpl: string | null | undefined,
  customer: { pontoReferencia?: string | null; observacoes?: string | null },
): string | undefined {
  const parts: string[] = [];
  const base = infCpl?.trim();
  if (base) parts.push(base);
  const ref = customer.pontoReferencia?.trim();
  if (ref) parts.push(`Ponto de referência: ${ref}`);
  const obs = customer.observacoes?.trim();
  if (obs) parts.push(obs);
  const result = parts.join(' | ');
  return result.length > 0 ? result : undefined;
}

/** "1234.5" → "1.234,50" (texto legal do infCpl é lido por gente, não por máquina). */
function brl(valor: string | number): string {
  return Number(valor).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/**
 * Anexa ao infCpl os textos legais que dependem do cálculo dos tributos:
 *
 *  - Crédito de ICMS do Simples (CSOSN 101/201/900 com vCredICMSSN > 0): texto do art. 59
 *    da Res. CGSN 140/2018 — "PERMITE O APROVEITAMENTO DO CRÉDITO DE ICMS NO VALOR DE R$ …;
 *    CORRESPONDENTE À ALÍQUOTA DE …%, NOS TERMOS DO ART. 23 DA LC 123/2006".
 *  - Valor aproximado dos tributos (Lei 12.741/2012), quando vTotTrib > 0 (o motor só o
 *    apura em venda a consumidor final): total, % sobre o valor da nota e, no Regime
 *    Normal, a divisão federal/estadual (Decreto 8.264/2014).
 *
 * Idempotente o bastante para a prévia: não duplica um texto que já esteja no infCpl.
 */
export function appendInfoTributariaToInfCpl(
  infCpl: string | null | undefined,
  calculo: {
    itens: Array<{ pCredSN?: string; valorCredSN?: string }>;
    totais: {
      valorTotal: string;
      valorCredSN: string;
      valorTotTrib: string;
      valorTotTribFederal: string;
      valorTotTribEstadual: string;
    };
  },
  crt: CodigoRegimeTributario,
): string | undefined {
  const parts: string[] = [];
  const base = infCpl?.trim();
  if (base) parts.push(base);
  const t = calculo.totais;

  if (Number(t.valorCredSN) > 0) {
    const aliquotas = new Set(
      calculo.itens
        .filter((i) => i.valorCredSN && Number(i.valorCredSN) > 0)
        .map((i) => Number(i.pCredSN ?? 0)),
    );
    const aliquota =
      aliquotas.size === 1
        ? `${[...aliquotas][0].toLocaleString('pt-BR', { maximumFractionDigits: 4 })}%`
        : 'INDICADA EM CADA ITEM';
    const texto =
      `PERMITE O APROVEITAMENTO DO CRÉDITO DE ICMS NO VALOR DE R$ ${brl(t.valorCredSN)}; ` +
      `CORRESPONDENTE À ALÍQUOTA DE ${aliquota}, NOS TERMOS DO ART. 23 DA LEI COMPLEMENTAR Nº 123, DE 2006`;
    if (!base?.includes('PERMITE O APROVEITAMENTO DO CRÉDITO DE ICMS')) parts.push(texto);
  }

  if (Number(t.valorTotTrib) > 0) {
    const pct =
      Number(t.valorTotal) > 0
        ? ` (${((Number(t.valorTotTrib) / Number(t.valorTotal)) * 100).toLocaleString('pt-BR', {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          })}%)`
        : '';
    const detalhe =
      crt === CodigoRegimeTributario.REGIME_NORMAL
        ? ` — Federais R$ ${brl(t.valorTotTribFederal)}; Estaduais R$ ${brl(t.valorTotTribEstadual)}`
        : ' — Simples Nacional';
    const texto =
      `Valor aproximado dos tributos: R$ ${brl(t.valorTotTrib)}${pct}${detalhe}. ` +
      'Fonte: cálculo próprio (Lei 12.741/2012)';
    if (!base?.includes('Valor aproximado dos tributos')) parts.push(texto);
  }

  const result = parts.join(' | ');
  return result.length > 0 ? result : undefined;
}

/**
 * Placeholders de cClassTrib que não existem na tabela oficial — entraram por seed/import
 * incompleto. Causam cStat 1023 ("Classificação Tributária do IBS/CBS inexistente").
 */
const CCLASSTRIB_PLACEHOLDERS = new Set(['000000', '100000', '999999']);

/**
 * Valida a configuração tributária EFETIVA do item (já com o override aplicado) contra os
 * erros recorrentes que só apareceriam como rejeição da SEFAZ. Retorna a lista de problemas
 * (vazia = ok). Pega:
 *  - Código de ICMS incoerente com o regime (Simples sem CSOSN / Normal sem CST).
 *  - cClassTrib do IBS/CBS ausente, fora do formato 6 dígitos, ou placeholder inválido.
 *  - PIS/COFINS sem CST no Regime Normal (evita emitir tributo zerado por engano — no
 *    Simples o builder usa CST 49 zerado, então não exigimos).
 *
 * NÃO valida o cClassTrib contra a tabela oficial completa (não embarcada) — só formato e
 * placeholders conhecidos. A SEFAZ continua sendo a autoridade final sobre o código.
 */
export function validarTributacaoItem(
  rule: {
    cstIcms?: string | null;
    csosnIcms?: string | null;
    cstIbsCbs?: string | null;
    cClassTrib?: string | null;
    cstPis?: string | null;
    cstCofins?: string | null;
  },
  crt: CodigoRegimeTributario,
  codigoProduto: string,
): string[] {
  const erros: string[] = [];
  const simples = crt !== CodigoRegimeTributario.REGIME_NORMAL;

  if (simples && !rule.csosnIcms) {
    erros.push(
      `Produto ${codigoProduto}: empresa do Simples Nacional exige CSOSN no ICMS ` +
        `(encontrado CST "${rule.cstIcms ?? '—'}"). Ajuste a tributação do produto ou ` +
        'informe o CSOSN na nota.',
    );
  }
  if (!simples && !rule.cstIcms) {
    erros.push(
      `Produto ${codigoProduto}: empresa do Regime Normal exige CST de ICMS ` +
        `(encontrado CSOSN "${rule.csosnIcms ?? '—'}").`,
    );
  }

  if (rule.cstIbsCbs) {
    const cc = rule.cClassTrib?.trim();
    if (!cc || !/^\d{6}$/.test(cc)) {
      erros.push(
        `Produto ${codigoProduto}: cClassTrib do IBS/CBS ausente ou inválido ("${cc ?? '—'}"). ` +
          'Deve ter 6 dígitos da tabela oficial (ex.: 000001 para tributação integral).',
      );
    } else if (CCLASSTRIB_PLACEHOLDERS.has(cc)) {
      erros.push(
        `Produto ${codigoProduto}: cClassTrib "${cc}" não existe na tabela oficial (placeholder). ` +
          'Use o código correto (ex.: 000001 para CST 000 — tributação integral).',
      );
    }
  }

  if (!simples) {
    if (!rule.cstPis) {
      erros.push(`Produto ${codigoProduto}: sem CST de PIS (Regime Normal) — configure a tributação.`);
    }
    if (!rule.cstCofins) {
      erros.push(`Produto ${codigoProduto}: sem CST de COFINS (Regime Normal) — configure a tributação.`);
    }
  }

  return erros;
}

/**
 * Grupos de ICMS em que os campos de ST (modBCST, vBCST, pICMSST, vICMSST) são OBRIGATÓRIOS
 * no XSD. ICMS90/ICMSSN900 também comportam ST, mas como campos opcionais.
 */
const CSOSN_ST_OBRIGATORIA = ['201', '202', '203'];
const CST_ST_OBRIGATORIA = ['10', '30', '70'];

/**
 * Confere, depois do motor, se o item cujo CST/CSOSN exige ST saiu com a ST calculada. Sem
 * MVA (ou com ST desligada na empresa) o motor só avisa, e o builder geraria o grupo sem os
 * campos de ST → cStat 225 ("Expected is modBCST"). Base de ST zerada passa no XSD, mas é
 * incoerente com um código que declara ST retida — também barramos.
 */
export function validarStCalculada(
  rule: { cstIcms?: string | null; csosnIcms?: string | null },
  resultado: Pick<ResultadoCalculoItem, 'baseIcmsST' | 'warnings' | 'calculadorasNaoAplicadas'>,
  codigoProduto: string,
  ncm: string,
  ufDestino: string,
): string[] {
  const codigo = rule.csosnIcms
    ? CSOSN_ST_OBRIGATORIA.includes(rule.csosnIcms) && `CSOSN ${rule.csosnIcms}`
    : rule.cstIcms &&
      CST_ST_OBRIGATORIA.includes(rule.cstIcms.padStart(2, '0')) &&
      `CST ${rule.cstIcms}`;
  if (!codigo) return [];

  const sugestao = rule.csosnIcms ? 'CSOSN sem ST (ex.: 102)' : 'CST sem ST (ex.: 00)';
  if (!resultado.baseIcmsST) {
    const motivo =
      resultado.calculadorasNaoAplicadas['icms-st'] ??
      resultado.warnings.find((w) => /MVA|alíquota interna/.test(w)) ??
      'ICMS-ST não calculado';
    return [
      `Produto ${codigoProduto} (NCM ${ncm}): ${codigo} exige ICMS-ST, mas a ST não foi ` +
        `calculada para ${ufDestino} — ${motivo}. Cadastre a MVA/alíquota de ST do produto ` +
        `ou use ${sugestao}.`,
    ];
  }
  if (!Number(resultado.baseIcmsST)) {
    return [
      `Produto ${codigoProduto} (NCM ${ncm}): ${codigo} com base de ICMS-ST zerada — ` +
        `confira o ajuste manual da ST ou use ${sugestao}.`,
    ];
  }
  return [];
}

function ajustarCfopOperacao(
  cfop: string,
  operacaoInterestadual: boolean,
  tipoOp: TipoOperacao,
): string {
  if (!/^[1256]\d{3}$/.test(cfop)) return cfop;
  const restante = cfop.slice(1);
  if (tipoOp === TipoOperacao.SAIDA) {
    return (operacaoInterestadual ? '6' : '5') + restante;
  }
  return (operacaoInterestadual ? '2' : '1') + restante;
}
