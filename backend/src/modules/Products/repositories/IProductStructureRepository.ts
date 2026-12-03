import { ProductComponent } from '../infra/typeorm/entities/ProductComponent';
import { SupplierProductLink } from '../infra/typeorm/entities/SupplierProductLink';

export interface ComponentInput {
  componentId: string;
  quantidade: string;
}

export interface UpsertSupplierLinkData {
  companyId: string;
  emitenteCnpj: string;
  codigoFornecedor: string;
  descricaoFornecedor?: string | null;
  unidadeFornecedor?: string | null;
  productId: string;
  fatorConversao: string;
}

/** Ficha técnica (product_components) e vínculos com o produto do fornecedor. */
export interface IProductStructureRepository {
  /** Componentes do produto, com o cadastro do componente carregado. */
  listComponents(companyId: string, productId: string): Promise<ProductComponent[]>;
  /** Todas as arestas da empresa (para checar ciclo e explodir a ficha). */
  listAllComponents(companyId: string): Promise<ProductComponent[]>;
  /** Troca a ficha inteira do produto numa transação. */
  replaceComponents(companyId: string, productId: string, items: ComponentInput[]): Promise<void>;

  listLinks(companyId: string, filter?: { productId?: string }): Promise<SupplierProductLink[]>;
  /** Cria ou atualiza pelo par (CNPJ do fornecedor, código do fornecedor). */
  upsertLink(data: UpsertSupplierLinkData): Promise<SupplierProductLink>;
  deleteLink(companyId: string, id: string): Promise<boolean>;
}
