import 'reflect-metadata';
import { resolve } from 'node:path';

import { Client } from 'pg';

import { isValidGtin, normalizeDigits } from '@shared/utils/document-validators';

import { MysqlDump, type DumpValue } from '../legacy-import/dump-parser';

/**
 * Recupera EAN e DUN dos produtos da VINHOS CANGUERA a partir do dump legado
 * (`tab_produto`), sem mexer em mais nada do cadastro.
 *
 *  - EAN (products.codigo_barras) ← CODBARRA_COMER.
 *  - DUN (products.dun) ← CODBARRA_TRI quando tem 14 dígitos e é diferente do EAN.
 *    (No dump de 11/06/2026 nenhum vinho tem DUN: CODBARRA_TRI vem vazio e o
 *    NITEM_CENTRIB das notas também.)
 *
 * O produto é achado pelo mesmo código que o import usou (CPROD, ou a PK quando o CPROD
 * está vazio; código repetido no dump vale a 1ª linha). Só preenche campo VAZIO: produto
 * que já tem outro código no cadastro é listado como conflito e não é alterado (use
 * FORCE=true para sobrescrever). GTIN com dígito verificador errado é ignorado.
 *
 * Execução (dry-run por padrão — mostra o que mudaria e faz ROLLBACK):
 *   IMPORT_DATABASE_URL="postgresql://..." npm run import:canguera-barras
 *   IMPORT_DATABASE_URL="postgresql://..." DRY_RUN=false npm run import:canguera-barras
 */

const DUMP_PATH =
  process.env.LEGACY_DUMP_PATH ?? resolve(process.cwd(), '..', 'dumps', 'Dump20260611.sql');
const DRY_RUN = (process.env.DRY_RUN ?? 'true').toLowerCase() !== 'false';
const FORCE = (process.env.FORCE ?? 'false').toLowerCase() === 'true';
const DB_URL = process.env.IMPORT_DATABASE_URL ?? '';
const DB_SSL = (process.env.IMPORT_DB_SSL ?? 'true').toLowerCase() !== 'false';
const CANGUERA_CNPJ = '55610836000108';

interface BarrasLegado {
  codigo: string;
  descricao: string;
  ean: string | null;
  dun: string | null;
}

function texto(value: DumpValue): string | null {
  if (value === null || value === undefined) return null;
  const s = String(value).trim();
  return s === '' ? null : s;
}

function gtin(value: DumpValue): string | null {
  const digitos = value === null || value === undefined ? '' : normalizeDigits(String(value));
  return digitos && !/^0+$/.test(digitos) ? digitos : null;
}

/** Lê `tab_produto` por nome de coluna e devolve os códigos de barras por código do produto. */
export function lerBarras(dump: MysqlDump): { barras: BarrasLegado[]; invalidos: string[] } {
  const corpo = dump.createTable('tab_produto');
  if (!corpo) throw new Error('CREATE TABLE `tab_produto` não encontrado no dump');
  const colunas = corpo
    .split('\n')
    .map((linha) => /^\s*`([^`]+)`\s/.exec(linha)?.[1])
    .filter((nome): nome is string => !!nome);

  const vistos = new Set<string>();
  const barras: BarrasLegado[] = [];
  const invalidos: string[] = [];
  for (const valores of dump.rows('tab_produto')) {
    const p = Object.fromEntries(colunas.map((c, i) => [c, i < valores.length ? valores[i] : null]));
    const cprod = texto(p.CPROD);
    const codigo = (cprod ?? String(p.PK_CODPRODUTO ?? '')).slice(0, 60);
    if (!codigo || vistos.has(codigo)) continue;
    vistos.add(codigo);

    const descricao = texto(p.DESCRICAO) ?? '';
    const comer = gtin(p.CODBARRA_COMER);
    const trib = gtin(p.CODBARRA_TRI);

    let ean: string | null = null;
    if (comer) {
      if (isValidGtin(comer)) ean = comer;
      else invalidos.push(`${codigo} ${descricao}: EAN ${comer} (dígito verificador não confere)`);
    }
    let dun: string | null = null;
    if (trib && trib !== comer && trib.length === 14) {
      if (isValidGtin(trib)) dun = trib;
      else invalidos.push(`${codigo} ${descricao}: DUN ${trib} (dígito verificador não confere)`);
    }
    // Código de 14 dígitos no campo comercial é DUN, não EAN da unidade.
    if (ean && ean.length === 14) {
      dun ??= ean;
      ean = null;
    }
    if (ean || dun) barras.push({ codigo, descricao, ean, dun });
  }
  return { barras, invalidos };
}

async function run(): Promise<void> {
  if (!DB_URL) throw new Error('Defina IMPORT_DATABASE_URL com a connection string do Postgres.');

  console.log(`Lendo dump: ${DUMP_PATH}`);
  const { barras, invalidos } = lerBarras(await MysqlDump.fromFile(DUMP_PATH));
  console.log(
    `No dump: ${barras.length} produto(s) com código de barras válido ` +
      `(${barras.filter((b) => b.ean).length} EAN, ${barras.filter((b) => b.dun).length} DUN).`,
  );

  const client = new Client({
    connectionString: DB_URL,
    ssl: DB_SSL ? { rejectUnauthorized: false } : undefined,
    keepAlive: true,
    connectionTimeoutMillis: 30000,
    statement_timeout: 120000,
    query_timeout: 120000,
  });
  await client.connect();
  console.log(`Modo: ${DRY_RUN ? 'DRY-RUN (nada é gravado)' : 'COMMIT'}${FORCE ? ' + FORCE' : ''}`);

  try {
    const empresa = await client.query<{ id: string }>(
      'SELECT id FROM companies WHERE cnpj = $1',
      [CANGUERA_CNPJ],
    );
    if (empresa.rows.length === 0) throw new Error(`Empresa ${CANGUERA_CNPJ} não encontrada.`);
    const companyId = empresa.rows[0].id;

    const atuais = await client.query<{
      id: string;
      codigo: string;
      codigo_barras: string | null;
      dun: string | null;
    }>(
      `SELECT id, codigo, codigo_barras, dun FROM products
        WHERE company_id = $1 AND deleted_at IS NULL AND codigo = ANY($2::text[])`,
      [companyId, barras.map((b) => b.codigo)],
    );
    const porCodigo = new Map(atuais.rows.map((p) => [p.codigo, p]));

    const atualizar: Array<{ id: string; ean: string | null; dun: string | null; linha: string }> = [];
    const conflitos: string[] = [];
    const ausentes: string[] = [];
    let jaIguais = 0;

    for (const b of barras) {
      const atual = porCodigo.get(b.codigo);
      if (!atual) {
        ausentes.push(`${b.codigo} ${b.descricao}`);
        continue;
      }
      const mudar = (novo: string | null, existente: string | null, campo: string): string | null => {
        if (!novo || novo === existente) return null;
        if (existente && !FORCE) {
          conflitos.push(`${b.codigo} ${b.descricao}: ${campo} no cadastro ${existente}, no dump ${novo}`);
          return null;
        }
        return novo;
      };
      const ean = mudar(b.ean, atual.codigo_barras, 'EAN');
      const dun = mudar(b.dun, atual.dun, 'DUN');
      if (!ean && !dun) {
        if ((!b.ean || b.ean === atual.codigo_barras) && (!b.dun || b.dun === atual.dun)) jaIguais++;
        continue;
      }
      atualizar.push({
        id: atual.id,
        ean,
        dun,
        linha:
          `${b.codigo.padEnd(8)} ${b.descricao.slice(0, 45).padEnd(45)} ` +
          `${ean ? `EAN ${atual.codigo_barras ?? '(vazio)'} → ${ean}` : ''}` +
          `${dun ? ` DUN ${atual.dun ?? '(vazio)'} → ${dun}` : ''}`,
      });
    }

    await client.query('BEGIN');
    for (const u of atualizar) {
      await client.query(
        `UPDATE products
            SET codigo_barras = COALESCE($2, codigo_barras),
                dun = COALESCE($3, dun),
                updated_at = now()
          WHERE id = $1`,
        [u.id, u.ean, u.dun],
      );
    }
    if (DRY_RUN) await client.query('ROLLBACK');
    else await client.query('COMMIT');

    console.log(`\n${DRY_RUN ? 'Seriam atualizados' : 'Atualizados'}: ${atualizar.length}`);
    for (const u of atualizar) console.log(`  ${u.linha}`);
    console.log(`Já estavam iguais: ${jaIguais}`);
    if (conflitos.length) {
      console.log(`\nConflitos (não alterados${FORCE ? '' : ' — FORCE=true sobrescreve'}): ${conflitos.length}`);
      for (const c of conflitos) console.log(`  ${c}`);
    }
    if (ausentes.length) {
      console.log(`\nNo dump mas sem produto com o mesmo código no cadastro: ${ausentes.length}`);
      for (const a of ausentes) console.log(`  ${a}`);
    }
    if (invalidos.length) {
      console.log(`\nIgnorados por dígito verificador inválido: ${invalidos.length}`);
      for (const i of invalidos) console.log(`  ${i}`);
    }
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    await client.end();
  }
}

if (require.main === module) {
  run().catch((err) => {
    console.error('Falha ao recuperar EAN/DUN:', err);
    process.exit(1);
  });
}
