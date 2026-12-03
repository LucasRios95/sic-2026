import { Repository } from 'typeorm';

import { appDataSource } from '@shared/infra/typeorm/data-source';

import {
  ComponentInput,
  IProductStructureRepository,
  UpsertSupplierLinkData,
} from '../../../repositories/IProductStructureRepository';
import { ProductComponent } from '../entities/ProductComponent';
import { SupplierProductLink } from '../entities/SupplierProductLink';

export class ProductStructureRepository implements IProductStructureRepository {
  private readonly components: Repository<ProductComponent>;
  private readonly links: Repository<SupplierProductLink>;

  constructor() {
    this.components = appDataSource.getRepository(ProductComponent);
    this.links = appDataSource.getRepository(SupplierProductLink);
  }

  async listComponents(companyId: string, productId: string): Promise<ProductComponent[]> {
    return this.components.find({
      where: { companyId, productId },
      relations: { component: true },
      order: { createdAt: 'ASC' },
    });
  }

  async listAllComponents(companyId: string): Promise<ProductComponent[]> {
    return this.components.find({ where: { companyId } });
  }

  async replaceComponents(
    companyId: string,
    productId: string,
    items: ComponentInput[],
  ): Promise<void> {
    await appDataSource.transaction(async (manager) => {
      await manager.delete(ProductComponent, { companyId, productId });
      if (items.length === 0) return;
      const entities = items.map((item) =>
        manager.create(ProductComponent, {
          companyId,
          productId,
          componentId: item.componentId,
          quantidade: item.quantidade,
        }),
      );
      await manager.save(ProductComponent, entities);
    });
  }

  async listLinks(
    companyId: string,
    filter: { productId?: string } = {},
  ): Promise<SupplierProductLink[]> {
    return this.links.find({
      where: { companyId, ...(filter.productId ? { productId: filter.productId } : {}) },
      relations: { product: true },
      order: { emitenteCnpj: 'ASC', codigoFornecedor: 'ASC' },
    });
  }

  async upsertLink(data: UpsertSupplierLinkData): Promise<SupplierProductLink> {
    const existing = await this.links.findOne({
      where: {
        companyId: data.companyId,
        emitenteCnpj: data.emitenteCnpj,
        codigoFornecedor: data.codigoFornecedor,
      },
    });
    const entity = existing
      ? this.links.merge(existing, data)
      : this.links.create(data);
    return this.links.save(entity);
  }

  async deleteLink(companyId: string, id: string): Promise<boolean> {
    const result = await this.links.delete({ companyId, id });
    return (result.affected ?? 0) > 0;
  }
}
