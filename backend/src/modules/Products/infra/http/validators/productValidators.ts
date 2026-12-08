import { z } from 'zod';

import { CstIbsCbs } from '@shared/types/fiscal-enums';
import { isValidGtin } from '@shared/utils/document-validators';

// Validação de valores monetários/percentuais como string (TypeORM Decimal => string).
const decimalString = z.string().regex(/^-?\d+(\.\d+)?$/, 'Valor decimal inválido');

/**
 * Schema base sem vigência — usado pelo endpoint "substituir regra vigente"
 * (validFrom/validTo são gerenciados pelo backend nesse fluxo).
 */
export const replaceCurrentTaxRuleSchema = z.object({
  cstIcms: z.string().max(4).optional().nullable(),
  csosnIcms: z.string().max(4).optional().nullable(),
  aliqIcms: decimalString.optional().nullable(),
  modBC: z.number().int().min(0).max(3).optional().nullable(),
  pRedBC: decimalString.optional().nullable(),
  pDif: decimalString
    .refine((v) => Number(v) >= 0 && Number(v) <= 100, 'Diferimento deve ficar entre 0 e 100%')
    .optional()
    .nullable(),
  importado: z.boolean().optional(),

  cstIcmsSt: z.string().max(4).optional().nullable(),
  modBCST: z.number().int().min(0).max(6).optional().nullable(),
  pMVAST: decimalString.optional().nullable(),
  pRedBCST: decimalString.optional().nullable(),
  pICMSST: decimalString.optional().nullable(),
  pICMSEfetivo: decimalString.optional().nullable(),

  motDesICMS: z.number().int().min(0).max(99).optional().nullable(),

  pFCP: decimalString.optional().nullable(),
  pFCPST: decimalString.optional().nullable(),
  pFCPSTRet: decimalString.optional().nullable(),

  cstIpi: z.string().max(4).optional().nullable(),
  cEnq: z.string().max(4).optional().nullable(),
  aliqIpi: decimalString.optional().nullable(),
  ipiPorUnidade: z.boolean().optional(),
  vUnidIpi: decimalString.optional().nullable(),

  cstPis: z.string().max(4).optional().nullable(),
  aliqPis: decimalString.optional().nullable(),
  cstCofins: z.string().max(4).optional().nullable(),
  aliqCofins: decimalString.optional().nullable(),
  pisCofinsPorUnidade: z.boolean().optional(),
  vUnidPis: decimalString.optional().nullable(),
  vUnidCofins: decimalString.optional().nullable(),

  cstIbsCbs: z.nativeEnum(CstIbsCbs).optional().nullable(),
  cClassTrib: z.string().max(10).optional().nullable(),
  aliqIbsProduto: decimalString.optional().nullable(),
  aliqCbsProduto: decimalString.optional().nullable(),
  cstIs: z.string().max(4).optional().nullable(),
  aliqIs: decimalString.optional().nullable(),
  incidenciaIs: z.boolean().optional(),
});

export const productTaxRuleSchema = z.object({
  cstIcms: z.string().max(4).optional().nullable(),
  csosnIcms: z.string().max(4).optional().nullable(),
  aliqIcms: decimalString.optional().nullable(),
  modBC: z.number().int().min(0).max(3).optional().nullable(),
  pRedBC: decimalString.optional().nullable(),
  pDif: decimalString
    .refine((v) => Number(v) >= 0 && Number(v) <= 100, 'Diferimento deve ficar entre 0 e 100%')
    .optional()
    .nullable(),
  importado: z.boolean().optional(),

  cstIcmsSt: z.string().max(4).optional().nullable(),
  modBCST: z.number().int().min(0).max(6).optional().nullable(),
  pMVAST: decimalString.optional().nullable(),
  pRedBCST: decimalString.optional().nullable(),
  pICMSST: decimalString.optional().nullable(),
  pICMSEfetivo: decimalString.optional().nullable(),

  motDesICMS: z.number().int().min(0).max(99).optional().nullable(),

  pFCP: decimalString.optional().nullable(),
  pFCPST: decimalString.optional().nullable(),
  pFCPSTRet: decimalString.optional().nullable(),

  cstIpi: z.string().max(4).optional().nullable(),
  cEnq: z.string().max(4).optional().nullable(),
  aliqIpi: decimalString.optional().nullable(),
  ipiPorUnidade: z.boolean().optional(),
  vUnidIpi: decimalString.optional().nullable(),

  cstPis: z.string().max(4).optional().nullable(),
  aliqPis: decimalString.optional().nullable(),
  cstCofins: z.string().max(4).optional().nullable(),
  aliqCofins: decimalString.optional().nullable(),
  pisCofinsPorUnidade: z.boolean().optional(),
  vUnidPis: decimalString.optional().nullable(),
  vUnidCofins: decimalString.optional().nullable(),

  cstIbsCbs: z.nativeEnum(CstIbsCbs).optional().nullable(),
  cClassTrib: z.string().max(10).optional().nullable(),
  aliqIbsProduto: decimalString.optional().nullable(),
  aliqCbsProduto: decimalString.optional().nullable(),
  cstIs: z.string().max(4).optional().nullable(),
  aliqIs: decimalString.optional().nullable(),
  incidenciaIs: z.boolean().optional(),

  validFrom: z.string().datetime({ offset: true }),
  validTo: z.string().datetime({ offset: true }).optional().nullable(),
});

const cfopCode = z
  .string()
  .regex(/^[123567]\d{3}$/, 'CFOP deve ter 4 dígitos iniciando com 1/2/3/5/6/7');

export const createProductSchema = z.object({
  codigo: z.string().min(1).max(60),
  codigoBarras: z
    .string()
    .regex(/^\d{8}$|^\d{12,14}$/, 'GTIN/EAN deve ter 8, 12, 13 ou 14 dígitos')
    .refine(isValidGtin, 'GTIN/EAN inválido — dígito verificador não confere')
    .optional()
    .nullable(),
  dun: z
    .string()
    .regex(/^\d{14}$/, 'DUN-14 deve ter 14 dígitos')
    .refine(isValidGtin, 'DUN-14 inválido — dígito verificador não confere')
    .optional()
    .nullable(),
  descricao: z.string().min(2).max(300),
  ncm: z.string().regex(/^\d{8}$/, 'NCM deve ter 8 dígitos'),
  cest: z.string().regex(/^\d{7}$/).optional().nullable(),
  origem: z.number().int().min(0).max(8),
  unidadeComercial: z.string().min(1).max(6),
  unidadeTributavel: z.string().min(1).max(6),
  cfopPadraoSaida: cfopCode.optional().nullable(),
  cfopPadraoEntrada: cfopCode.optional().nullable(),
  pesoLiquido: decimalString.optional().nullable(),
  pesoBruto: decimalString.optional().nullable(),
  controlaEstoque: z.boolean().optional(),
  initialTaxRule: productTaxRuleSchema.optional(),
});

export const updateProductSchema = createProductSchema
  .omit({ codigo: true, initialTaxRule: true })
  .partial();

export const listProductsQuerySchema = z.object({
  search: z.string().optional(),
  ncm: z.string().regex(/^\d{8}$/).optional(),
  active: z
    .string()
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true')),
  limit: z.coerce.number().int().positive().max(200).optional(),
  offset: z.coerce.number().int().nonnegative().optional(),
});

// --- Ficha técnica e vínculo com o produto do fornecedor ---

const quantidadePositiva = z
  .string()
  .regex(/^\d+(\.\d{1,6})?$/, 'Quantidade inválida (até 6 casas decimais)')
  .refine((v) => Number(v) > 0, 'A quantidade deve ser maior que zero');

export const replaceComponentsSchema = z.object({
  items: z
    .array(
      z.object({
        componentId: z.string().uuid(),
        quantidade: quantidadePositiva,
      }),
    )
    .max(200),
});

export const upsertSupplierLinkSchema = z.object({
  emitenteCnpj: z
    .string()
    .transform((v) => v.replace(/\D/g, ''))
    .refine((v) => v.length === 14 || v.length === 11, 'CNPJ/CPF do fornecedor inválido'),
  codigoFornecedor: z.string().trim().min(1).max(60),
  descricaoFornecedor: z.string().trim().max(300).optional().nullable(),
  unidadeFornecedor: z.string().trim().max(6).optional().nullable(),
  productId: z.string().uuid(),
  fatorConversao: quantidadePositiva.default('1'),
});

export const listSupplierLinksQuerySchema = z.object({
  productId: z.string().uuid().optional(),
});
