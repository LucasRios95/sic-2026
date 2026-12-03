import { Router } from 'express';

import { AddProductTaxRuleController } from '@modules/Products/useCases/AddProductTaxRule/AddProductTaxRuleController';
import { CreateProductController } from '@modules/Products/useCases/CreateProduct/CreateProductController';
import { DeleteProductController } from '@modules/Products/useCases/DeleteProduct/DeleteProductController';
import { GetProductController } from '@modules/Products/useCases/GetProduct/GetProductController';
import { ListProductsController } from '@modules/Products/useCases/ListProducts/ListProductsController';
import { ProductStructureController } from '@modules/Products/useCases/ProductStructure/ProductStructureController';
import { ReplaceCurrentTaxRuleController } from '@modules/Products/useCases/ReplaceCurrentTaxRule/ReplaceCurrentTaxRuleController';
import { UpdateProductController } from '@modules/Products/useCases/UpdateProduct/UpdateProductController';
import { requireAuth } from '@shared/infra/http/middlewares/requireAuth';
import { requirePermission } from '@shared/infra/http/middlewares/requirePermission';
import { tenantContext } from '@shared/infra/http/middlewares/tenantContext';
import { validate } from '@shared/infra/http/middlewares/validate';

import {
  createProductSchema,
  listProductsQuerySchema,
  listSupplierLinksQuerySchema,
  productTaxRuleSchema,
  replaceComponentsSchema,
  replaceCurrentTaxRuleSchema,
  updateProductSchema,
  upsertSupplierLinkSchema,
} from '../validators/productValidators';

export const productsRoutes = Router();

const create = new CreateProductController();
const update = new UpdateProductController();
const list = new ListProductsController();
const get = new GetProductController();
const remove = new DeleteProductController();
const addRule = new AddProductTaxRuleController();
const replaceCurrentRule = new ReplaceCurrentTaxRuleController();
const structure = new ProductStructureController();

productsRoutes.use(requireAuth, tenantContext({ required: true }));

// Vínculos produto do fornecedor → produto do cadastro. Antes de `/:id` para o
// "supplier-links" não ser lido como id de produto.
productsRoutes.get(
  '/supplier-links',
  requirePermission('catalog.read', 'admin.full'),
  validate({ query: listSupplierLinksQuerySchema }),
  (req, res) => structure.listLinks(req, res),
);
productsRoutes.put(
  '/supplier-links',
  requirePermission('catalog.write', 'admin.full'),
  validate({ body: upsertSupplierLinkSchema }),
  (req, res) => structure.upsertLink(req, res),
);
productsRoutes.delete(
  '/supplier-links/:linkId',
  requirePermission('catalog.write', 'admin.full'),
  (req, res) => structure.deleteLink(req, res),
);

productsRoutes.get(
  '/',
  requirePermission('catalog.read', 'admin.full'),
  validate({ query: listProductsQuerySchema }),
  (req, res) => list.handle(req, res),
);
productsRoutes.get('/:id', requirePermission('catalog.read', 'admin.full'), (req, res) =>
  get.handle(req, res),
);
productsRoutes.post(
  '/',
  requirePermission('catalog.write', 'admin.full'),
  validate({ body: createProductSchema }),
  (req, res) => create.handle(req, res),
);
productsRoutes.put(
  '/:id',
  requirePermission('catalog.write', 'admin.full'),
  validate({ body: updateProductSchema }),
  (req, res) => update.handle(req, res),
);
productsRoutes.delete(
  '/:id',
  requirePermission('catalog.write', 'admin.full'),
  (req, res) => remove.handle(req, res),
);

// Regra tributária do produto — caminho aninhado para deixar claro o vínculo
// e habilitar permissões dedicadas (`tax-rule.write`) sem se misturar com cadastros básicos.
productsRoutes.post(
  '/:id/tax-rules',
  requirePermission('tax-rule.write', 'catalog.write', 'admin.full'),
  validate({ body: productTaxRuleSchema }),
  (req, res) => addRule.handle(req, res),
);

// Substitui a regra vigente (fluxo "editar" para correções rápidas via UI). Atomicamente
// encerra a janela aberta e cria uma nova vigente a partir de "agora". Histórico é preservado.
productsRoutes.put(
  '/:id/tax-rules/current',
  requirePermission('tax-rule.write', 'catalog.write', 'admin.full'),
  validate({ body: replaceCurrentTaxRuleSchema }),
  (req, res) => replaceCurrentRule.handle(req, res),
);

// Ficha técnica: componentes e quantidade por unidade do produto.
productsRoutes.get('/:id/components', requirePermission('catalog.read', 'admin.full'), (req, res) =>
  structure.getComponents(req, res),
);
productsRoutes.put(
  '/:id/components',
  requirePermission('catalog.write', 'admin.full'),
  validate({ body: replaceComponentsSchema }),
  (req, res) => structure.replaceComponents(req, res),
);
