import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Migration: ficha técnica dos produtos e vínculo produto do fornecedor → produto do
 * cadastro. Base do relatório de estoque (o "Relatório de Estoque" do SIC WEB).
 *
 *  - product_components: componentes de cada produto e a quantidade por unidade.
 *  - supplier_product_links: (CNPJ do fornecedor, código dele) → produto, com fator de
 *    conversão da unidade do fornecedor para a do cadastro.
 */
export class CreateFichaTecnicaEVinculoFornecedor1716342700000 implements MigrationInterface {
  name = 'CreateFichaTecnicaEVinculoFornecedor1716342700000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "product_components" (
        "id" uuid PRIMARY KEY,
        "company_id" uuid NOT NULL REFERENCES "companies"("id") ON DELETE CASCADE,
        "product_id" uuid NOT NULL REFERENCES "products"("id") ON DELETE CASCADE,
        "component_id" uuid NOT NULL REFERENCES "products"("id") ON DELETE RESTRICT,
        "quantidade" numeric(18,6) NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "ck_product_components_quantidade" CHECK ("quantidade" > 0),
        CONSTRAINT "ck_product_components_self" CHECK ("product_id" <> "component_id")
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "uq_product_components" ON "product_components" ("product_id", "component_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_product_components_company" ON "product_components" ("company_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_product_components_component" ON "product_components" ("component_id")`,
    );

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "supplier_product_links" (
        "id" uuid PRIMARY KEY,
        "company_id" uuid NOT NULL REFERENCES "companies"("id") ON DELETE CASCADE,
        "emitente_cnpj" varchar(14) NOT NULL,
        "codigo_fornecedor" varchar(60) NOT NULL,
        "descricao_fornecedor" varchar(300),
        "unidade_fornecedor" varchar(6),
        "product_id" uuid NOT NULL REFERENCES "products"("id") ON DELETE CASCADE,
        "fator_conversao" numeric(18,6) NOT NULL DEFAULT 1,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "ck_supplier_product_links_fator" CHECK ("fator_conversao" > 0)
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "uq_supplier_product_links" ON "supplier_product_links" ("company_id", "emitente_cnpj", "codigo_fornecedor")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_supplier_product_links_product" ON "supplier_product_links" ("product_id")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "supplier_product_links"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "product_components"`);
  }
}
