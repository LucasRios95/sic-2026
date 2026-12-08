import { z } from 'zod';

import { ReceivedDocumentStatus, TipoManifestacao } from '../../../domain/nfe-recepcao-enums';

export const sincronizarRecebidosSchema = z.object({
  certificateVaultRef: z.string().min(3).max(200),
  maxIterations: z.number().int().positive().max(50).optional(),
  resetCursor: z.boolean().optional(),
  /** nfe = SEFAZ (Distribuição DF-e); nfse = Portal Nacional (ADN). Default: as duas. */
  fontes: z
    .array(z.enum(['nfe', 'nfse']))
    .min(1)
    .optional(),
});

export const importarXmlRecebidoSchema = z.object({
  arquivos: z
    .array(
      z.object({
        nome: z.string().min(1).max(255),
        xmlBase64: z.string().min(1),
      }),
    )
    .min(1)
    .max(100),
});

export const manifestarSchema = z
  .object({
    tipo: z.nativeEnum(TipoManifestacao),
    justificativa: z.string().min(15).max(255).optional(),
    certificateVaultRef: z.string().min(3).max(200),
  })
  .refine(
    (d) => {
      const requer =
        d.tipo === TipoManifestacao.DESCONHECIMENTO_OPERACAO ||
        d.tipo === TipoManifestacao.OPERACAO_NAO_REALIZADA;
      return !requer || (d.justificativa && d.justificativa.trim().length >= 15);
    },
    {
      message: 'Justificativa obrigatória (≥ 15 chars) para DESCONHECIMENTO/OPERACAO_NAO_REALIZADA',
      path: ['justificativa'],
    },
  );

export const listReceivedDocumentsQuerySchema = z.object({
  status: z.nativeEnum(ReceivedDocumentStatus).optional(),
  emitenteCnpj: z
    .string()
    .regex(/^\d{14}$/)
    .optional(),
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
  categoria: z.enum(['MERCADORIA', 'SERVICO', 'TRANSPORTE', 'OUTROS']).optional(),
  search: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().positive().max(200).optional(),
  offset: z.coerce.number().int().nonnegative().optional(),
});

/** Download em lote (.zip): XML, PDF (DANFE/DANFSe) ou os dois, dos documentos escolhidos. */
export const arquivosRecebidosSchema = z.object({
  ids: z.array(z.string().uuid()).min(1).max(500),
  conteudo: z.enum(['xml', 'pdf', 'ambos']).default('xml'),
});
