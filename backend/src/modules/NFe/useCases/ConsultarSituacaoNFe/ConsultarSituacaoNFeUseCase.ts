import { inject, injectable } from 'tsyringe';

import { ICertificateRepository } from '@modules/Certificates/repositories/ICertificateRepository';
import { BusinessRuleError, NotFoundError } from '@shared/errors';

import { DocumentStatus } from '../../domain/nfe-enums';
import { INFeRepository } from '../../repositories/INFeRepository';
import { ReconcileNFeUseCase } from '../ReconcileNFe/ReconcileNFeUseCase';

interface IRequest {
  companyId: string;
  nfeId: string;
}

interface IResponse {
  status: DocumentStatus;
  /** `true` quando a nota saiu de PROCESSING. */
  resolved: boolean;
  cStat: string | null;
  xMotivo: string | null;
}

/**
 * Consulta manual da situação de uma NF-e em PROCESSING — disparada pelo faturista
 * quando a transmissão falhou por comunicação. É a mesma reconciliação do worker
 * (`ReconcileNFeUseCase`), só que sob demanda e com escopo da empresa do usuário:
 * o deploy de serviço único não roda o worker, então sem isso a nota fica travada.
 */
@injectable()
export class ConsultarSituacaoNFeUseCase {
  constructor(
    @inject('NFeRepository')
    private readonly nfeRepository: INFeRepository,

    @inject('CertificateRepository')
    private readonly certificateRepository: ICertificateRepository,

    @inject(ReconcileNFeUseCase)
    private readonly reconcile: ReconcileNFeUseCase,
  ) {}

  async execute(request: IRequest): Promise<IResponse> {
    const nfe = await this.nfeRepository.findById(request.companyId, request.nfeId);
    if (!nfe) throw new NotFoundError('NF-e não encontrada');

    if (nfe.status !== DocumentStatus.PROCESSING) {
      return {
        status: nfe.status,
        resolved: true,
        cStat: nfe.cStat ?? null,
        xMotivo: nfe.xMotivo ?? null,
      };
    }

    const cert = await this.certificateRepository.findActiveForCompany(request.companyId);
    if (!cert) {
      throw new BusinessRuleError(
        'Empresa sem certificado digital ativo — cadastre o certificado para consultar a SEFAZ.',
        'NFE_NO_ACTIVE_CERTIFICATE',
      );
    }

    const result = await this.reconcile.execute({
      nfeId: nfe.id,
      certificateVaultRef: cert.vaultRef,
    });

    return {
      status: result.nfe.status,
      resolved: result.resolved,
      cStat: result.cStat,
      xMotivo: result.xMotivo ?? null,
    };
  }
}
