import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Plus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';

import { ApiError } from '@/lib/api';
import { formatQuantidade, parseDecimal, toDecimalInput } from '@/lib/format';
import { Button } from '@/shared/components/ui/Button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/shared/components/ui/Card';
import { Input } from '@/shared/components/ui/Input';
import { SearchCombobox } from '@/shared/components/ui/SearchCombobox';

import { loadProductOption, searchProductOptions } from './productOptions';
import {
  deleteSupplierLink,
  getProduct,
  getProductComponents,
  listSupplierLinks,
  replaceProductComponents,
} from './products-api';

interface Linha {
  key: string;
  componentId: string;
  quantidade: string;
  unidade: string;
}

let sequencia = 0;
const novaChave = (): string => `linha-${++sequencia}`;

/**
 * Ficha técnica do produto: componentes e quantidade de cada um por UMA unidade do
 * produto. Alimenta o relatório de estoque (consumo presumido na venda).
 */
export function FichaTecnicaCard({
  productId,
  unidadeProduto,
}: {
  productId: string;
  unidadeProduto: string;
}): React.ReactElement {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ['product-components', productId],
    queryFn: () => getProductComponents(productId),
  });
  const [linhas, setLinhas] = useState<Linha[]>([]);

  useEffect(() => {
    if (!query.data) return;
    setLinhas(
      query.data.map((item) => ({
        key: novaChave(),
        componentId: item.componentId,
        quantidade: toDecimalInput(Number(item.quantidade).toString()),
        unidade: item.unidade,
      })),
    );
  }, [query.data]);

  const mutation = useMutation({
    mutationFn: () =>
      replaceProductComponents(
        productId,
        linhas
          .filter((linha) => linha.componentId)
          .map((linha) => ({
            componentId: linha.componentId,
            quantidade: parseDecimal(linha.quantidade),
          })),
      ),
    onSuccess: (data) => {
      queryClient.setQueryData(['product-components', productId], data);
      toast.success('Ficha técnica salva.');
    },
    onError: (error) => {
      toast.error(error instanceof ApiError ? error.message : 'Falha ao salvar a ficha técnica.');
    },
  });

  const atualizar = (key: string, patch: Partial<Linha>): void =>
    setLinhas((atual) => atual.map((linha) => (linha.key === key ? { ...linha, ...patch } : linha)));

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Ficha técnica</CardTitle>
        <CardDescription>
          Componentes (matéria-prima, embalagem, insumos) usados em 1 {unidadeProduto || 'unidade'}{' '}
          deste produto, na unidade do cadastro de cada componente. Cada venda do produto
          consome os componentes no relatório de estoque.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {query.isLoading ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Carregando…
          </p>
        ) : (
          <>
            {linhas.length === 0 && (
              <p className="text-sm text-muted-foreground">
                Sem ficha técnica — o produto é tratado como comprado/revendido.
              </p>
            )}
            {linhas.map((linha) => (
              <div key={linha.key} className="grid gap-2 sm:grid-cols-[1fr_10rem_auto] sm:items-center">
                <SearchCombobox
                  value={linha.componentId}
                  onChange={(id) => {
                    atualizar(linha.key, { componentId: id, unidade: '' });
                    if (id) {
                      void getProduct(id).then((produto) =>
                        atualizar(linha.key, { unidade: produto.unidadeComercial }),
                      );
                    }
                  }}
                  fetchOptions={async (term) =>
                    (await searchProductOptions(term)).filter((option) => option.value !== productId)
                  }
                  loadSelected={loadProductOption}
                  placeholder="Buscar componente por código ou descrição…"
                  emptyHint="Nenhum produto encontrado."
                />
                <div className="flex items-center gap-2">
                  <Input
                    inputMode="decimal"
                    placeholder="Qtd"
                    value={linha.quantidade}
                    onChange={(e) => atualizar(linha.key, { quantidade: e.target.value })}
                  />
                  {linha.unidade && (
                    <span className="text-xs text-muted-foreground">{linha.unidade}</span>
                  )}
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  title="Remover componente"
                  onClick={() => setLinhas((atual) => atual.filter((item) => item.key !== linha.key))}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
            <div className="flex flex-wrap justify-between gap-2 pt-1">
              <Button
                type="button"
                variant="outline"
                onClick={() =>
                  setLinhas((atual) => [
                    ...atual,
                    { key: novaChave(), componentId: '', quantidade: '', unidade: '' },
                  ])
                }
              >
                <Plus className="h-4 w-4" /> Adicionar componente
              </Button>
              <Button type="button" loading={mutation.isPending} onClick={() => mutation.mutate()}>
                Salvar ficha técnica
              </Button>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * Itens de fornecedores vinculados a este produto (criados em Relatórios › Compras ›
 * Por produto). Aqui só lista e permite desfazer.
 */
export function VinculosFornecedorCard({ productId }: { productId: string }): React.ReactElement {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ['supplier-links', productId],
    queryFn: () => listSupplierLinks({ productId }),
  });
  const remover = useMutation({
    mutationFn: deleteSupplierLink,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['supplier-links', productId] });
      toast.success('Vínculo removido.');
    },
    onError: () => toast.error('Falha ao remover o vínculo.'),
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Comprado de fornecedores como</CardTitle>
        <CardDescription>
          Itens das NF-e de compra ligados a este produto. Para vincular, use Relatórios ›
          Compras › Por produto.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {query.isLoading ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Carregando…
          </p>
        ) : (query.data ?? []).length === 0 ? (
          <p className="text-sm text-muted-foreground">Nenhum item de fornecedor vinculado.</p>
        ) : (
          <table className="w-full text-sm">
            <thead className="text-xs uppercase text-muted-foreground">
              <tr>
                <th className="py-2 text-left">Fornecedor (CNPJ)</th>
                <th className="py-2 text-left">Código / descrição do fornecedor</th>
                <th className="py-2 text-right">Conversão</th>
                <th />
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {(query.data ?? []).map((link) => (
                <tr key={link.id}>
                  <td className="py-2 font-mono text-xs">{link.emitenteCnpj}</td>
                  <td className="py-2">
                    <span className="font-mono text-xs">{link.codigoFornecedor}</span>{' '}
                    {link.descricaoFornecedor}
                  </td>
                  <td className="whitespace-nowrap py-2 text-right tabular-nums">
                    1 {link.unidadeFornecedor || 'un.'} = {formatQuantidade(link.fatorConversao)}{' '}
                    {link.produtoUnidade}
                  </td>
                  <td className="py-2 text-right">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      title="Remover vínculo"
                      onClick={() => remover.mutate(link.id)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </CardContent>
    </Card>
  );
}
