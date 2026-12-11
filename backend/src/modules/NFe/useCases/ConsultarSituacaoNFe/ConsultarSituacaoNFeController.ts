import { Request, Response } from 'express';
import { container } from 'tsyringe';

import { ConsultarSituacaoNFeUseCase } from './ConsultarSituacaoNFeUseCase';

export class ConsultarSituacaoNFeController {
  async handle(request: Request, response: Response): Promise<Response> {
    const useCase = container.resolve(ConsultarSituacaoNFeUseCase);
    const result = await useCase.execute({
      companyId: request.companyId!,
      nfeId: request.params.id as string,
    });
    return response.json({ data: result });
  }
}
