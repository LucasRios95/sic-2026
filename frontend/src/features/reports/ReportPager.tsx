import { ChevronLeft, ChevronRight } from 'lucide-react';

import { cn } from '@/lib/utils';

export const PAGE_SIZES = [10, 25, 50, 100, 0] as const; // 0 = todos

interface ReportPagerProps {
  total: number;
  page: number;
  /** 0 = mostrar todas as linhas. */
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
  /** Opções do "Exibir" (padrão: 10, 25, 50, 100 e Todos). */
  sizes?: readonly number[];
}

/**
 * Rodapé da tabela: "Exibir 10/25/50/100/Todos", "Mostrando 1–25 de 340" e páginas
 * numeradas com reticências (2 de cada lado da atual), no padrão do QualyMind.
 */
export function ReportPager({
  total,
  page,
  pageSize,
  onPageChange,
  onPageSizeChange,
  sizes = PAGE_SIZES,
}: ReportPagerProps): React.ReactElement {
  const size = pageSize === 0 ? Math.max(total, 1) : pageSize;
  const totalPages = Math.max(1, Math.ceil(total / size));
  const current = Math.min(Math.max(1, page), totalPages);
  const first = total === 0 ? 0 : (current - 1) * size + 1;
  const last = Math.min(current * size, total);

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-2.5 text-xs print:hidden">
      <div className="flex items-center gap-2 text-muted-foreground">
        <label htmlFor="report-page-size">Exibir</label>
        <select
          id="report-page-size"
          value={pageSize}
          onChange={(e) => onPageSizeChange(Number(e.target.value))}
          className="h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label="Linhas por página"
        >
          {sizes.map((option) => (
            <option key={option} value={option}>
              {option === 0 ? 'Todos' : option}
            </option>
          ))}
        </select>
        <span>
          {total === 0
            ? 'Nenhum resultado'
            : `Mostrando ${first.toLocaleString('pt-BR')}–${last.toLocaleString('pt-BR')} de ${total.toLocaleString('pt-BR')}`}
        </span>
      </div>

      {totalPages > 1 && (
        <nav aria-label="Paginação">
          <ul className="flex items-center gap-1">
            <PageButton
              label={<ChevronLeft className="h-3.5 w-3.5" />}
              ariaLabel="Página anterior"
              disabled={current === 1}
              onClick={() => onPageChange(current - 1)}
            />
            {pageItems(current, totalPages).map((item, index) =>
              item === '…' ? (
                <li key={`gap-${index}`} className="px-1.5 text-muted-foreground">
                  …
                </li>
              ) : (
                <PageButton
                  key={item}
                  label={item.toLocaleString('pt-BR')}
                  ariaLabel={`Página ${item}`}
                  active={item === current}
                  onClick={() => onPageChange(item)}
                />
              ),
            )}
            <PageButton
              label={<ChevronRight className="h-3.5 w-3.5" />}
              ariaLabel="Próxima página"
              disabled={current === totalPages}
              onClick={() => onPageChange(current + 1)}
            />
          </ul>
        </nav>
      )}
    </div>
  );
}

/** [1, '…', 4, 5, 6, 7, 8, '…', 20] — janela de 2 páginas em volta da atual. */
function pageItems(current: number, totalPages: number): Array<number | '…'> {
  const start = Math.max(1, current - 2);
  const end = Math.min(totalPages, current + 2);
  const items: Array<number | '…'> = [];
  if (start > 1) {
    items.push(1);
    if (start > 2) items.push('…');
  }
  for (let p = start; p <= end; p++) items.push(p);
  if (end < totalPages) {
    if (end < totalPages - 1) items.push('…');
    items.push(totalPages);
  }
  return items;
}

function PageButton({
  label,
  ariaLabel,
  active = false,
  disabled = false,
  onClick,
}: {
  label: React.ReactNode;
  ariaLabel: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
}): React.ReactElement {
  return (
    <li>
      <button
        type="button"
        aria-label={ariaLabel}
        aria-current={active ? 'page' : undefined}
        disabled={disabled}
        onClick={onClick}
        className={cn(
          'inline-flex h-8 min-w-8 items-center justify-center rounded-md border px-2 font-medium tabular-nums transition-colors',
          active
            ? 'border-primary bg-primary text-primary-foreground'
            : 'border-border bg-background text-foreground hover:bg-muted',
          disabled && 'pointer-events-none opacity-40',
        )}
      >
        {label}
      </button>
    </li>
  );
}
