import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  FileCode2,
  FileText,
  Link2,
  Loader2,
  Sparkles,
  TriangleAlert,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import {
  abrirPdfRecebido,
  baixarXmlRecebido,
} from "@/features/recepcao/recepcao-api";

import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

import { type ReportColumn, type Row, TONE_CLASSES } from "./reportCatalog";
import {
  type CellValue,
  formatCell,
  isEmpty,
  isNumeric,
  sumColumn,
} from "./reportFormat";

export interface SortState {
  key: string;
  direction: "asc" | "desc";
}

interface ReportTableProps {
  columns: ReportColumn[];
  /** Linhas da página atual. */
  rows: Row[];
  /** Todas as linhas que passaram pelos filtros — base da linha de total. */
  filteredRows: Row[];
  sort: SortState | null;
  onSort: (key: string) => void;
  /** Expandido: textos longos quebram linha em vez de truncar. */
  expanded: boolean;
  onLink?: (row: Row) => void;
}

/**
 * Tabela dos relatórios no padrão das listagens do QualyMind: cabeçalho em caixa alta
 * com ordenação por coluna, códigos em fonte mono, badges coloridos, barra no "% do
 * total", negativos em vermelho e uma linha de total que soma só o que está filtrado.
 */
export function ReportTable({
  columns,
  rows,
  filteredRows,
  sort,
  onSort,
  expanded,
  onLink,
}: ReportTableProps): React.ReactElement {
  const somaveis = columns.filter(
    (column) => column.format === "money" && !column.noSum,
  );
  const temTotal = somaveis.length > 0 && filteredRows.length > 1;
  const primeiraSomavel = columns.findIndex((column) =>
    somaveis.includes(column),
  );

  return (
    <div className="overflow-x-auto print:overflow-visible">
      <table className="w-full min-w-max text-[13px] print:min-w-0 print:text-[10px]">
        <thead>
          <tr className="border-b border-border bg-muted/50">
            {columns.map((column) => {
              const ativo = sort?.key === column.key;
              const Icone = !ativo
                ? ArrowUpDown
                : sort.direction === "asc"
                  ? ArrowUp
                  : ArrowDown;
              return (
                <th
                  key={column.key}
                  scope="col"
                  aria-sort={
                    ativo
                      ? sort.direction === "asc"
                        ? "ascending"
                        : "descending"
                      : undefined
                  }
                  className={cn(
                    "whitespace-nowrap px-4 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground print:px-1.5 print:py-1",
                    isNumeric(column) ? "text-right" : "text-left",
                  )}
                >
                  {column.format === "files" ? (
                    <span className="block text-right">{column.label}</span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onSort(column.key)}
                      className={cn(
                        "group inline-flex items-center gap-1 uppercase hover:text-foreground",
                        isNumeric(column) && "flex-row-reverse",
                        ativo && "text-foreground",
                      )}
                      title="Ordenar"
                    >
                      {column.label}
                      <Icone
                        className={cn(
                          "h-3 w-3 shrink-0 print:hidden",
                          ativo
                            ? "opacity-100"
                            : "opacity-0 group-hover:opacity-50",
                        )}
                      />
                    </button>
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody className="divide-y divide-border/70">
          {rows.map((row, index) => (
            <tr
              key={index}
              className="transition-colors hover:bg-muted/40 print:break-inside-avoid"
            >
              {columns.map((column) => (
                <td
                  key={column.key}
                  className={cn(
                    "px-4 py-2.5 text-foreground print:px-1.5 print:py-1",
                    expanded ? "align-top" : "align-middle",
                    isNumeric(column) &&
                      "whitespace-nowrap text-right tabular-nums",
                  )}
                >
                  <Cell
                    column={column}
                    row={row}
                    expanded={expanded}
                    onLink={onLink}
                  />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {temTotal && (
          <tfoot>
            <tr className="border-t-2 border-border bg-muted/40 font-semibold">
              {columns.map((column, index) => {
                if (index === 0 && primeiraSomavel !== 0) {
                  return (
                    <td
                      key={column.key}
                      colSpan={primeiraSomavel}
                      className="px-4 py-2.5 text-xs uppercase tracking-wider text-muted-foreground print:px-1.5"
                    >
                      Total das {filteredRows.length.toLocaleString("pt-BR")}{" "}
                      linhas filtradas
                    </td>
                  );
                }
                if (index < primeiraSomavel) return null;
                return (
                  <td
                    key={column.key}
                    className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums print:px-1.5"
                  >
                    {somaveis.includes(column)
                      ? formatMoney(sumColumn(filteredRows, column.key))
                      : ""}
                  </td>
                );
              })}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}

function Cell({
  column,
  row,
  expanded,
  onLink,
}: {
  column: ReportColumn;
  row: Row;
  expanded: boolean;
  onLink?: (row: Row) => void;
}): React.ReactElement {
  const value: CellValue = row[column.key];

  if (column.format === "link")
    return <LinkCell row={row} value={value} onLink={onLink} />;
  if (column.format === "files")
    return <FilesCell row={row} id={value} pdf={column.pdf} />;
  if (isEmpty(value))
    return <span className="text-muted-foreground/60">—</span>;

  const texto = formatCell(column, value);

  switch (column.format) {
    case "code":
      return (
        <span className="font-mono text-[12px] font-semibold text-accent">
          {texto}
        </span>
      );
    case "mono":
      return (
        <span className="whitespace-nowrap font-mono text-[12px] text-muted-foreground">
          {texto}
        </span>
      );
    case "document":
      return (
        <span className="whitespace-nowrap font-mono text-[12px] text-muted-foreground">
          {texto}
        </span>
      );
    case "badge": {
      const tone = column.tones?.[String(value)];
      if (!tone) {
        return (
          <span className="inline-block whitespace-nowrap rounded-md bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
            {texto}
          </span>
        );
      }
      return (
        <span
          className={cn(
            "inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold",
            TONE_CLASSES[tone],
          )}
        >
          <span className="text-[7px] leading-none">●</span>
          {texto}
        </span>
      );
    }
    case "percent": {
      const pct = Math.min(100, Math.max(0, Number(value)));
      return (
        <span className="inline-flex items-center justify-end gap-2">
          <span className="h-1.5 w-14 overflow-hidden rounded-full bg-muted print:hidden">
            <span
              className="block h-full rounded-full bg-primary"
              style={{ width: `${pct}%` }}
            />
          </span>
          {texto}
        </span>
      );
    }
    case "money":
    case "quantity":
    case "integer":
      return (
        <span
          className={cn(Number(value) < 0 && "font-semibold text-destructive")}
        >
          {texto}
        </span>
      );
    case "date":
      return (
        <span className="whitespace-nowrap text-muted-foreground">{texto}</span>
      );
    default:
      return (
        <span
          title={column.long ? texto : undefined}
          className={cn(
            column.long &&
              (expanded
                ? "block min-w-[200px] max-w-[420px] whitespace-normal"
                : "block max-w-[260px] truncate"),
          )}
        >
          {texto}
        </span>
      );
  }
}

/** Vínculo do item do fornecedor: vinculado (verde), sugestão pelo EAN/DUN (roxo) ou pendente (âmbar). */
function LinkCell({
  row,
  value,
  onLink,
}: {
  row: Row;
  value: CellValue;
  onLink?: (row: Row) => void;
}): React.ReactElement {
  const vinculado = !isEmpty(value);
  const sugestao =
    !vinculado && !isEmpty(row.sugestao) ? String(row.sugestao) : null;
  const tone = vinculado ? "success" : sugestao ? "accent" : "warning";
  const Icone = vinculado ? Link2 : sugestao ? Sparkles : TriangleAlert;
  const texto = vinculado
    ? String(value)
    : sugestao
      ? `Sugestão: ${sugestao}`
      : "Vincular";

  return (
    <button
      type="button"
      onClick={() => onLink?.(row)}
      title={vinculado ? "Alterar vínculo" : "Vincular ao produto do cadastro"}
      className={cn(
        "inline-flex max-w-[280px] items-center gap-1.5 rounded-full px-2.5 py-1 text-left text-[11px] font-semibold transition-opacity hover:opacity-80 print:bg-transparent print:p-0",
        TONE_CLASSES[tone],
      )}
    >
      <Icone className="h-3 w-3 shrink-0 print:hidden" />
      <span className="truncate">{texto}</span>
    </button>
  );
}

/**
 * XML e PDF (DANFE/DANFSe) da nota recebida. Nota só com o resumo da SEFAZ não tem
 * arquivo; NFS-e municipal não tem DANFSe padronizado.
 */
function FilesCell({
  row,
  id,
  pdf,
}: {
  row: Row;
  id: CellValue;
  pdf?: string;
}): React.ReactElement {
  const [baixando, setBaixando] = useState<"xml" | "pdf" | null>(null);
  if (isEmpty(id)) return <span className="text-muted-foreground/60">—</span>;
  const docId = String(id);
  const temXml = Number(row.temXml) === 1;
  const temPdf = !!pdf && temXml && row.tipo !== "NFSE_MUNICIPAL";
  const dica = temXml
    ? undefined
    : "Só temos o resumo da SEFAZ: manifeste a ciência para liberar o XML.";

  async function executar(
    qual: "xml" | "pdf",
    acao: () => Promise<void>,
  ): Promise<void> {
    setBaixando(qual);
    try {
      await acao();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Falha ao baixar o arquivo.",
      );
    } finally {
      setBaixando(null);
    }
  }

  const classe =
    "inline-flex h-7 items-center gap-1 rounded-md border border-border px-2 text-[11px] font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary disabled:cursor-not-allowed disabled:opacity-40";
  return (
    <span className="flex items-center justify-end gap-1 print:hidden">
      <button
        type="button"
        className={classe}
        disabled={!temXml || baixando !== null}
        title={dica ?? "Baixar o XML"}
        onClick={() => void executar("xml", () => baixarXmlRecebido(docId))}
      >
        {baixando === "xml" ? (
          <Loader2 className="h-3 w-3 animate-spin" />
        ) : (
          <FileCode2 className="h-3 w-3" />
        )}
        XML
      </button>
      {pdf && (
        <button
          type="button"
          className={classe}
          disabled={!temPdf || baixando !== null}
          title={
            dica ??
            (temPdf
              ? `Abrir o ${pdf}`
              : "NFS-e municipal: baixe o PDF no portal da prefeitura")
          }
          onClick={() => void executar("pdf", () => abrirPdfRecebido(docId))}
        >
          {baixando === "pdf" ? (
            <Loader2 className="h-3 w-3 animate-spin" />
          ) : (
            <FileText className="h-3 w-3" />
          )}
          {pdf}
        </button>
      )}
    </span>
  );
}
