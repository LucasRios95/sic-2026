import { NsuCursor } from '../infra/typeorm/entities/NsuCursor';

export interface INsuCursorRepository {
  /** Carrega (ou cria com cursor=0) o cursor para o par (empresa, origem). */
  findOrCreate(companyId: string, origem: string): Promise<NsuCursor>;

  /**
   * Avança o cursor após processar um lote. `pausedUntil` informado grava a pausa
   * (null limpa); omitido mantém a pausa atual.
   */
  advance(
    id: string,
    newValue: string,
    lastCStat: string | null,
    pausedUntil?: Date | null,
  ): Promise<void>;

  /** Reinicia o cursor para permitir uma reconsulta completa da distribuição DF-e. */
  reset(id: string, lastCStat?: string | null): Promise<void>;
}
