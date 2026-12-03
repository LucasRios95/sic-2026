import type { ComboboxOption } from '@/shared/components/ui/SearchCombobox';
import type { Product } from '@/shared/types/fiscal';

import { getProduct, listProducts } from './products-api';

/** Opção do combobox de produto: código + descrição em duas linhas. */
export function productOption(product: Pick<Product, 'id' | 'codigo' | 'descricao' | 'unidadeComercial'>): ComboboxOption {
  return {
    value: product.id,
    label: `${product.codigo} — ${product.descricao}`,
    render: (
      <div className="flex flex-col gap-0.5">
        <span className="font-mono text-xs">
          {product.codigo} · {product.unidadeComercial}
        </span>
        <span className="line-clamp-1 text-sm">{product.descricao}</span>
      </div>
    ),
  };
}

export async function searchProductOptions(term: string): Promise<ComboboxOption[]> {
  const result = await listProducts({ search: term || undefined, active: true, limit: 50 });
  return result.items.map(productOption);
}

export async function loadProductOption(id: string): Promise<ComboboxOption | null> {
  if (!id) return null;
  return productOption(await getProduct(id));
}
