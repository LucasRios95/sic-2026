import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';

import { BaseEntity } from '@shared/infra/typeorm/BaseEntity';

import { Product } from './Product';

/**
 * Vínculo entre o item como o fornecedor o vende (CNPJ + código dele) e o produto do
 * cadastro. As NF-e de compra não têm o nosso código; é este vínculo que permite somar
 * as compras no produto certo.
 *
 * `fatorConversao`: quantas unidades do cadastro equivalem a 1 unidade do fornecedor
 * (ex.: fornecedor vende em CX com 12 → fator 12; vende em KG e o cadastro é em G →
 * fator 1000). Substitui o "× 1000" fixo por produto que o SIC WEB usava.
 */
@Entity('supplier_product_links')
@Index('uq_supplier_product_links', ['companyId', 'emitenteCnpj', 'codigoFornecedor'], {
  unique: true,
})
@Index('idx_supplier_product_links_product', ['productId'])
export class SupplierProductLink extends BaseEntity {
  @Column({ name: 'company_id', type: 'uuid' })
  companyId!: string;

  @Column({ name: 'emitente_cnpj', type: 'varchar', length: 14 })
  emitenteCnpj!: string;

  @Column({ name: 'codigo_fornecedor', type: 'varchar', length: 60 })
  codigoFornecedor!: string;

  @Column({ name: 'descricao_fornecedor', type: 'varchar', length: 300, nullable: true })
  descricaoFornecedor?: string | null;

  @Column({ name: 'unidade_fornecedor', type: 'varchar', length: 6, nullable: true })
  unidadeFornecedor?: string | null;

  @Column({ name: 'product_id', type: 'uuid' })
  productId!: string;

  @ManyToOne(() => Product, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'product_id' })
  product?: Product;

  @Column({ name: 'fator_conversao', type: 'numeric', precision: 18, scale: 6, default: 1 })
  fatorConversao!: string;
}
