import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Migration: DUN-14 do produto.
 *
 *  - products.dun → GTIN-14 da embalagem de transporte (caixa), ao lado do EAN da
 *    unidade (codigo_barras). Fica no cadastro, nos relatórios e na busca; a NF-e
 *    continua levando o EAN da unidade em cEAN/cEANTrib.
 */
export class AddProductDun1716342800000 implements MigrationInterface {
  name = 'AddProductDun1716342800000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "dun" varchar(14)`);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_products_dun" ON "products"("dun")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_products_dun"`);
    await queryRunner.query(`ALTER TABLE "products" DROP COLUMN IF EXISTS "dun"`);
  }
}
