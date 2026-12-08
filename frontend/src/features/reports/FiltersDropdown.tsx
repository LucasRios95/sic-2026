import { ChevronDown, SlidersHorizontal } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { cn } from '@/lib/utils';

interface FiltersDropdownProps {
  /** Quantos filtros estão ativos — vira o contador do botão. */
  activeCount: number;
  onClear: () => void;
  children: React.ReactNode;
}

/**
 * Botão "Filtros" com painel suspenso (o `list-filtros-panel` do QualyMind): fecha
 * ao clicar fora ou com Esc, e o botão fica destacado com o contador quando há filtro.
 */
export function FiltersDropdown({
  activeCount,
  onClear,
  children,
}: FiltersDropdownProps): React.ReactElement {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent): void => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((value) => !value)}
        className={cn(
          'inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors',
          activeCount > 0
            ? 'border-primary/50 bg-primary-soft text-primary'
            : 'border-border bg-background text-muted-foreground hover:border-primary/40 hover:text-foreground',
        )}
      >
        <SlidersHorizontal className="h-3.5 w-3.5" />
        Filtros
        {activeCount > 0 && (
          <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold text-primary-foreground">
            {activeCount}
          </span>
        )}
        <ChevronDown className="h-3 w-3 opacity-60" />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Filtros do relatório"
          className="absolute right-0 top-full z-40 mt-1.5 w-[340px] rounded-lg border border-border bg-popover p-3.5 shadow-lg"
        >
          <div className="space-y-3">{children}</div>
          <div className="mt-3 flex justify-between border-t border-border pt-2.5">
            <button
              type="button"
              onClick={onClear}
              className="text-xs font-medium text-primary hover:underline"
            >
              Limpar filtros
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="text-xs font-medium text-muted-foreground hover:text-foreground"
            >
              Fechar
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function FilterGroup({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor?: string;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <div>
      <label
        htmlFor={htmlFor}
        className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-muted-foreground"
      >
        {label}
      </label>
      {children}
    </div>
  );
}
