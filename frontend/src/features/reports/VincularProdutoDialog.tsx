import { useMutation } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';

import { loadProductOption, searchProductOptions } from '@/features/products/productOptions';
import { deleteSupplierLink, getProduct, upsertSupplierLink } from '@/features/products/products-api';
import { ApiError } from '@/lib/api';
import { parseDecimal, toDecimalInput } from '@/lib/format';
import { Button } from '@/shared/components/ui/Button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/shared/components/ui/Dialog';
import { Input } from '@/shared/components/ui/Input';
import { Label } from '@/shared/components/ui/Label';
import { SearchCombobox } from '@/shared/components/ui/SearchCombobox';

/** Linha do relatório Compras › Por produto que está sendo vinculada. */
export interface ItemFornecedor {
  fornecedor: string;
  cnpj: string;
  codigo: string;
  descricao: string;
  unidade: string;
  vinculoId: string | null;
  produtoId: string | null;
  fatorConversao: string | null;
  /** Produto do cadastro com o mesmo EAN/DUN do item — pré-selecionado quando não há vínculo. */
  sugestaoProdutoId?: string | null;
}

/**
 * Liga o item como o fornecedor o vende (CNPJ + código dele) a um produto do cadastro,
 * com o fator de conversão da unidade do fornecedor para a do cadastro.
 */
export function VincularProdutoDialog({
  item,
  onClose,
  onSaved,
}: {
  item: ItemFornecedor | null;
  onClose: () => void;
  onSaved: () => void;
}): React.ReactElement {
  const [productId, setProductId] = useState('');
  const [fator, setFator] = useState('1');
  const [unidadeCadastro, setUnidadeCadastro] = useState('');

  useEffect(() => {
    setProductId(item?.produtoId ?? item?.sugestaoProdutoId ?? '');
    setFator(toDecimalInput(item?.fatorConversao ? Number(item.fatorConversao).toString() : '1'));
  }, [item]);

  useEffect(() => {
    setUnidadeCadastro('');
    if (!productId) return;
    void getProduct(productId).then((produto) => setUnidadeCadastro(produto.unidadeComercial));
  }, [productId]);

  const salvar = useMutation({
    mutationFn: () =>
      upsertSupplierLink({
        emitenteCnpj: item!.cnpj,
        codigoFornecedor: item!.codigo,
        descricaoFornecedor: item!.descricao,
        unidadeFornecedor: item!.unidade || null,
        productId,
        fatorConversao: parseDecimal(fator) || '1',
      }),
    onSuccess: () => {
      toast.success('Item vinculado ao produto.');
      onSaved();
    },
    onError: (error) =>
      toast.error(error instanceof ApiError ? error.message : 'Falha ao vincular o item.'),
  });

  const remover = useMutation({
    mutationFn: () => deleteSupplierLink(item!.vinculoId!),
    onSuccess: () => {
      toast.success('Vínculo removido.');
      onSaved();
    },
    onError: () => toast.error('Falha ao remover o vínculo.'),
  });

  return (
    <Dialog open={item !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Vincular ao produto do cadastro</DialogTitle>
          <DialogDescription>
            Todas as compras deste item, deste fornecedor, passam a somar no produto escolhido
            (relatório de estoque).
          </DialogDescription>
        </DialogHeader>

        {item && (
          <div className="space-y-4">
            <div className="rounded-md bg-muted/50 p-3 text-sm">
              <p className="font-medium">{item.fornecedor}</p>
              <p className="text-muted-foreground">
                <span className="font-mono">{item.codigo}</span> — {item.descricao}
                {item.unidade ? ` (${item.unidade})` : ''}
              </p>
            </div>

            <div className="space-y-1.5">
              <Label>Produto do cadastro</Label>
              <SearchCombobox
                value={productId}
                onChange={setProductId}
                fetchOptions={searchProductOptions}
                loadSelected={loadProductOption}
                placeholder="Buscar por código ou descrição…"
                emptyHint="Nenhum produto encontrado."
              />
              {!item.produtoId && item.sugestaoProdutoId && productId === item.sugestaoProdutoId && (
                <p className="text-xs text-muted-foreground">
                  Sugerido porque o EAN/DUN da nota do fornecedor é o deste produto — confira e
                  ajuste a conversão antes de salvar.
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <Label>Conversão de unidade</Label>
              <div className="flex items-center gap-2 text-sm">
                <span className="whitespace-nowrap">1 {item.unidade || 'unidade'} do fornecedor =</span>
                <Input
                  className="w-32"
                  inputMode="decimal"
                  value={fator}
                  onChange={(e) => setFator(e.target.value)}
                />
                <span className="whitespace-nowrap">{unidadeCadastro || 'unidade(s)'} do cadastro</span>
              </div>
              <p className="text-xs text-muted-foreground">
                Ex.: fornecedor vende em CX com 12 e o cadastro é em UN → 12. Vende em KG e o
                cadastro é em G → 1000.
              </p>
            </div>
          </div>
        )}

        <DialogFooter className="gap-2">
          {item?.vinculoId && (
            <Button
              type="button"
              variant="outline"
              loading={remover.isPending}
              onClick={() => remover.mutate()}
            >
              Remover vínculo
            </Button>
          )}
          <Button
            type="button"
            disabled={!productId}
            loading={salvar.isPending}
            onClick={() => salvar.mutate()}
          >
            Salvar vínculo
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
