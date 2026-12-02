import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Migration: recepção de NFS-e do Portal Nacional (ADN) e pausa da Distribuição DF-e.
 *
 *  - received_documents.chave_acesso 44 → 50: a chave da NFS-e Nacional tem 50 dígitos
 *    (a da NF-e/CT-e continua com 44).
 *  - origem_captura_enum + 'adn_nfse': documento baixado da distribuição do ADN.
 *  - nsu_cursors.paused_until: depois do cStat 137 (nada novo), do 656 (consumo indevido)
 *    ou do fim da fila (ultNSU = maxNSU), a SEFAZ só aceita nova consulta após 1 h
 *    (NT 2014.002). Consultar antes disso gera o próprio 656 e bloqueia o CNPJ por 1 h.
 */
export class RecepcaoAdnNfseEPausaNsu1716342600000 implements MigrationInterface {
  name = 'RecepcaoAdnNfseEPausaNsu1716342600000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "received_documents" ALTER COLUMN "chave_acesso" TYPE varchar(50)`,
    );
    await queryRunner.query(`ALTER TYPE "origem_captura_enum" ADD VALUE IF NOT EXISTS 'adn_nfse'`);
    await queryRunner.query(
      `ALTER TABLE "nsu_cursors" ADD COLUMN IF NOT EXISTS "paused_until" timestamptz`,
    );
    // O cursor da NF-e avançava para o maxNSU (maior NSU existente) em vez do ultNSU
    // (último pesquisado) e pulava tudo o que estava entre os dois. Zerar uma vez faz a
    // próxima sincronização rebaixar o que a SEFAZ ainda guarda (~90 dias); o upsert por
    // chave não duplica o que já foi gravado.
    await queryRunner.query(
      `UPDATE "nsu_cursors" SET "cursor_value" = '0', "last_c_stat" = NULL WHERE "origem" = 'sefaz_nfe_cte'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "nsu_cursors" DROP COLUMN IF EXISTS "paused_until"`);
    // Valor de enum não se remove no Postgres; chave de 50 só volta a 44 sem NFS-e Nacional.
    await queryRunner.query(
      `ALTER TABLE "received_documents" ALTER COLUMN "chave_acesso" TYPE varchar(44)`,
    );
  }
}
