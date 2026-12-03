import { Request, Response } from 'express';
import { container } from 'tsyringe';

import {
  DeleteSupplierLinkUseCase,
  GetProductComponentsUseCase,
  ListSupplierLinksUseCase,
  ReplaceProductComponentsUseCase,
  UpsertSupplierLinkUseCase,
} from './ProductStructureUseCases';

export class ProductStructureController {
  async getComponents(request: Request, response: Response): Promise<Response> {
    const result = await container
      .resolve(GetProductComponentsUseCase)
      .execute(request.companyId!, String(request.params.id));
    return response.json({ data: result });
  }

  async replaceComponents(request: Request, response: Response): Promise<Response> {
    const result = await container
      .resolve(ReplaceProductComponentsUseCase)
      .execute(request.companyId!, String(request.params.id), request.body.items);
    return response.json({ data: result });
  }

  async listLinks(request: Request, response: Response): Promise<Response> {
    const productId = typeof request.query.productId === 'string' ? request.query.productId : undefined;
    const result = await container
      .resolve(ListSupplierLinksUseCase)
      .execute(request.companyId!, { productId });
    return response.json({ data: result });
  }

  async upsertLink(request: Request, response: Response): Promise<Response> {
    const result = await container
      .resolve(UpsertSupplierLinkUseCase)
      .execute({ ...request.body, companyId: request.companyId! });
    return response.json({ data: result });
  }

  async deleteLink(request: Request, response: Response): Promise<Response> {
    await container
      .resolve(DeleteSupplierLinkUseCase)
      .execute(request.companyId!, String(request.params.linkId));
    return response.status(204).send();
  }
}
