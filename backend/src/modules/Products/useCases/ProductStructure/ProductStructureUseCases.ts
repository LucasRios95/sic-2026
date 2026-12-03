import { inject, injectable } from 'tsyringe';

import { BusinessRuleError, NotFoundError, ValidationError } from '@shared/errors';

import { encontrarCiclo } from '../../domain/fichaTecnica';
import { SupplierProductLink } from '../../infra/typeorm/entities/SupplierProductLink';
import { IProductRepository } from '../../repositories/IProductRepository';
import {
  ComponentInput,
  IProductStructureRepository,
  UpsertSupplierLinkData,
} from '../../repositories/IProductStructureRepository';

export interface ComponentView {
  id: string;
  componentId: string;
  codigo: string;
  descricao: string;
  unidade: string;
  quantidade: string;
}

@injectable()
export class GetProductComponentsUseCase {
  constructor(
    @inject('ProductRepository') private readonly products: IProductRepository,
    @inject('ProductStructureRepository') private readonly structure: IProductStructureRepository,
  ) {}

  async execute(companyId: string, productId: string): Promise<ComponentView[]> {
    const product = await this.products.findById(companyId, productId);
    if (!product) throw new NotFoundError('Produto não encontrado');
    const items = await this.structure.listComponents(companyId, productId);
    return items.map((item) => ({
      id: item.id,
      componentId: item.componentId,
      codigo: item.component?.codigo ?? '',
      descricao: item.component?.descricao ?? '',
      unidade: item.component?.unidadeComercial ?? '',
      quantidade: item.quantidade,
    }));
  }
}

@injectable()
export class ReplaceProductComponentsUseCase {
  constructor(
    @inject('ProductRepository') private readonly products: IProductRepository,
    @inject('ProductStructureRepository') private readonly structure: IProductStructureRepository,
  ) {}

  /**
   * Troca a ficha técnica inteira. Recusa: componente igual ao produto, componente
   * repetido, componente de outra empresa/excluído e ficha que forme ciclo.
   */
  async execute(
    companyId: string,
    productId: string,
    items: ComponentInput[],
  ): Promise<ComponentView[]> {
    const product = await this.products.findById(companyId, productId);
    if (!product) throw new NotFoundError('Produto não encontrado');

    const ids = items.map((item) => item.componentId);
    if (ids.includes(productId)) {
      throw new ValidationError('O produto não pode ser componente dele mesmo', {
        field: 'items',
      });
    }
    if (new Set(ids).size !== ids.length) {
      throw new ValidationError('Componente repetido na ficha técnica', { field: 'items' });
    }

    const componentes = await Promise.all(
      ids.map((id) => this.products.findById(companyId, id)),
    );
    const faltando = ids.filter((_, index) => !componentes[index]);
    if (faltando.length > 0) {
      throw new ValidationError('Componente não encontrado no cadastro', {
        field: 'items',
        componentIds: faltando,
      });
    }

    const arestas = await this.structure.listAllComponents(companyId);
    const ciclo = encontrarCiclo(productId, ids, arestas);
    if (ciclo) {
      const nomes = await Promise.all(
        ciclo.map(async (id) => (await this.products.findById(companyId, id))?.codigo ?? id),
      );
      throw new BusinessRuleError(
        `A ficha técnica forma um ciclo: ${nomes.join(' → ')}`,
        'PRODUCT_COMPONENT_CYCLE',
        { ciclo },
      );
    }

    await this.structure.replaceComponents(companyId, productId, items);
    return new GetProductComponentsUseCase(this.products, this.structure).execute(
      companyId,
      productId,
    );
  }
}

export interface SupplierLinkView {
  id: string;
  emitenteCnpj: string;
  codigoFornecedor: string;
  descricaoFornecedor: string | null;
  unidadeFornecedor: string | null;
  productId: string;
  produtoCodigo: string;
  produtoDescricao: string;
  produtoUnidade: string;
  fatorConversao: string;
}

function toLinkView(link: SupplierProductLink): SupplierLinkView {
  return {
    id: link.id,
    emitenteCnpj: link.emitenteCnpj,
    codigoFornecedor: link.codigoFornecedor,
    descricaoFornecedor: link.descricaoFornecedor ?? null,
    unidadeFornecedor: link.unidadeFornecedor ?? null,
    productId: link.productId,
    produtoCodigo: link.product?.codigo ?? '',
    produtoDescricao: link.product?.descricao ?? '',
    produtoUnidade: link.product?.unidadeComercial ?? '',
    fatorConversao: link.fatorConversao,
  };
}

@injectable()
export class ListSupplierLinksUseCase {
  constructor(
    @inject('ProductStructureRepository') private readonly structure: IProductStructureRepository,
  ) {}

  async execute(companyId: string, filter: { productId?: string }): Promise<SupplierLinkView[]> {
    const links = await this.structure.listLinks(companyId, filter);
    return links.map(toLinkView);
  }
}

@injectable()
export class UpsertSupplierLinkUseCase {
  constructor(
    @inject('ProductRepository') private readonly products: IProductRepository,
    @inject('ProductStructureRepository') private readonly structure: IProductStructureRepository,
  ) {}

  async execute(data: UpsertSupplierLinkData): Promise<SupplierLinkView> {
    const product = await this.products.findById(data.companyId, data.productId);
    if (!product) throw new NotFoundError('Produto não encontrado');
    const link = await this.structure.upsertLink(data);
    link.product = product;
    return toLinkView(link);
  }
}

@injectable()
export class DeleteSupplierLinkUseCase {
  constructor(
    @inject('ProductStructureRepository') private readonly structure: IProductStructureRepository,
  ) {}

  async execute(companyId: string, id: string): Promise<void> {
    const removed = await this.structure.deleteLink(companyId, id);
    if (!removed) throw new NotFoundError('Vínculo não encontrado');
  }
}
