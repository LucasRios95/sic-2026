import { useEffect, useState } from 'react';

/**
 * `useState` guardado no localStorage: o filtro da tela volta quando o usuário reabre a
 * lista (como o ListaEstado do QualyMind). Trocar a `key` relê o valor guardado nela.
 * Valor ilegível ou storage indisponível caem no `initial`, sem erro.
 */
export function usePersistentState<T>(
  key: string,
  initial: T,
): [T, (value: T | ((previous: T) => T)) => void] {
  const [state, setState] = useState<{ key: string; value: T }>(() => ({
    key,
    value: read(key, initial),
  }));

  // Chave nova (outro relatório): relê o que estava guardado nela.
  const value = state.key === key ? state.value : read(key, initial);
  if (state.key !== key) setState({ key, value });

  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // Storage cheio ou bloqueado: o estado segue só em memória.
    }
  }, [key, value]);

  const set = (next: T | ((previous: T) => T)): void =>
    setState((current) => {
      const base = current.key === key ? current.value : read(key, initial);
      const resolved = typeof next === 'function' ? (next as (previous: T) => T)(base) : next;
      return { key, value: resolved };
    });

  return [value, set];
}

function read<T>(key: string, initial: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return initial;
    const parsed = JSON.parse(raw) as unknown;
    // Objeto guardado por uma versão anterior pode não ter campos novos.
    if (isPlainObject(initial) && isPlainObject(parsed)) return { ...initial, ...parsed } as T;
    return typeof parsed === typeof initial ? (parsed as T) : initial;
  } catch {
    return initial;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
