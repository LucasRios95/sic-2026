import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';

import { BaseEntity } from '@shared/infra/typeorm/BaseEntity';

import { Product } from './Product';

/**
 * Linha da ficha técnica: quanto de um componente (matéria-prima, embalagem, insumo)
 * vai em UMA unidade comercial do produto. A quantidade está na unidade comercial do
 * componente — ex.: vinho 750 ml → 0,75 L de vinho base, 1 UN de garrafa, 1 UN de rolha.
 *
 * Usada no relatório de estoque: cada saída do produto consome os componentes na
 * proporção da ficha (produção presumida na venda, como fazia o SIC WEB).
 */
@Entity('product_components')
@Index('uq_product_components', ['productId', 'componentId'], { unique: true })
@Index('idx_product_components_company', ['companyId'])
@Index('idx_product_components_component', ['componentId'])
export class ProductComponent extends BaseEntity {
  @Column({ name: 'company_id', type: 'uuid' })
  companyId!: string;

  @Column({ name: 'product_id', type: 'uuid' })
  productId!: string;

  @Column({ name: 'component_id', type: 'uuid' })
  componentId!: string;

  @ManyToOne(() => Product, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'component_id' })
  component?: Product;

  @Column({ type: 'numeric', precision: 18, scale: 6 })
  quantidade!: string;
}
