import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import {
  AlertCircle,
  ArrowDownLeft,
  Boxes,
  Briefcase,
  Download,
  FileCode2,
  FileText,
  Inbox,
  Loader2,
  MoreHorizontal,
  RefreshCw,
  Search,
  Truck,
  Upload,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import {
  fileToBase64,
  listCertificates,
} from "@/features/certificates/certificates-api";
import { ManifestDialog } from "@/features/recepcao/ManifestDialog";
import {
  abrirPdfRecebido,
  baixarRecebidosLote,
  baixarXmlRecebido,
  type CategoriaDfe,
  type ConteudoLote,
  type FonteRecepcao,
  importarXmlRecebido,
  listReceivedDocuments,
  type ReceivedDocument,
  type ReceivedDocumentListItem,
  type ReceivedDocumentStatus,
  syncRecebidos,
  type TipoDFe,
  type ValoresDocumento,
} from "@/features/recepcao/recepcao-api";
import { IconBox } from "@/features/reports/IconBox";
import { TONE_CLASSES, type Tone } from "@/features/reports/reportCatalog";
import { ReportPager } from "@/features/reports/ReportPager";
import { ApiError } from "@/lib/api";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import { PageContainer } from "@/shared/components/PageContainer";
import { Button } from "@/shared/components/ui/Button";
import { Card } from "@/shared/components/ui/Card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/shared/components/ui/Dialog";
import { Input } from "@/shared/components/ui/Input";
import { Label } from "@/shared/components/ui/Label";
import { Select } from "@/shared/components/ui/Select";
import { usePersistentState } from "@/shared/hooks/usePersistentState";

const STATUS_LABEL: Record<ReceivedDocumentStatus, string> = {
  PENDENTE: "Pendente",
  CONFERIDO: "Conferido",
  ESCRITURADO: "Escriturado",
  DEVOLVIDO: "Devolvido",
};

const STATUS_TONE: Record<ReceivedDocumentStatus, Tone> = {
  PENDENTE: "warning",
  CONFERIDO: "info",
  ESCRITURADO: "success",
  DEVOLVIDO: "destructive",
};

interface CategoriaDef {
  key: CategoriaDfe;
  label: string;
  descricao: string;
  tone: Tone;
  icon: React.ComponentType<{ className?: string }>;
  /** Nome do PDF da categoria (DANFE, DANFSe) — nulo quando o sistema não gera. */
  pdf: string | null;
  /** Rótulo da coluna de quem emitiu o documento. */
  emitente: string;
}

const CATEGORIAS: CategoriaDef[] = [
  {
    key: "MERCADORIA",
    label: "Mercadorias",
    descricao: "NF-e de entrada de mercadoria",
    tone: "info",
    icon: Boxes,
    pdf: "DANFE",
    emitente: "Fornecedor",
  },
  {
    key: "SERVICO",
    label: "Serviços",
    descricao: "NFS-e de serviços tomados",
    tone: "accent",
    icon: Briefcase,
    pdf: "DANFSe",
    emitente: "Prestador",
  },
  {
    key: "TRANSPORTE",
    label: "Transporte",
    descricao: "CT-e de fretes contratados",
    tone: "warning",
    icon: Truck,
    pdf: null,
    emitente: "Transportadora",
  },
  {
    key: "OUTROS",
    label: "Outros",
    descricao: "MDF-e, NFCom e outros",
    tone: "neutral",
    icon: FileText,
    pdf: null,
    emitente: "Emitente",
  },
];

/** Colunas de valor de cada aba: o que interessa em cada tipo de documento. */
interface ColunaValor {
  key: keyof ValoresDocumento;
  label: string;
}

const COLUNAS_VALOR: Record<CategoriaDfe, ColunaValor[]> = {
  MERCADORIA: [
    { key: "valorProdutos", label: "Produtos" },
    { key: "valorFrete", label: "Frete" },
    { key: "valorSeguro", label: "Seguro" },
    { key: "valorDesconto", label: "Desconto" },
    { key: "valorOutros", label: "Outras desp." },
    { key: "valorIpi", label: "IPI" },
    { key: "valorIcmsSt", label: "ICMS-ST" },
  ],
  SERVICO: [
    { key: "valorServicos", label: "Serviços" },
    { key: "valorIss", label: "ISS" },
    { key: "valorRetencoes", label: "Retenções" },
    { key: "valorLiquido", label: "Líquido" },
  ],
  TRANSPORTE: [
    { key: "valorPrestacao", label: "Prestação" },
    { key: "valorIcms", label: "ICMS" },
  ],
  OUTROS: [],
};

/** Tipos com PDF desenhado pelo sistema a partir do XML (DANFE / DANFSe). */
const TEM_PDF = new Set<TipoDFe>(["NFE_55", "NFCE_65", "NFSE_NACIONAL"]);

const PAGE_SIZES = [10, 25, 50, 100, 200] as const;

interface Filtros {
  categoria: CategoriaDfe;
  status: ReceivedDocumentStatus | "";
  pageSize: number;
}

const FILTROS_INICIAIS: Filtros = {
  categoria: "MERCADORIA",
  status: "",
  pageSize: 25,
};

export function InboxRecebidosPage(): React.ReactElement {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [filtros, setFiltros] = usePersistentState<Filtros>(
    "sic-recebidos:filtros",
    FILTROS_INICIAIS,
  );
  const [periodo, setPeriodo] = usePersistentState("sic-recebidos:periodo", {
    from: "",
    to: "",
  });
  const [busca, setBusca] = useState("");
  const [buscaAplicada, setBuscaAplicada] = useState("");
  const [page, setPage] = useState(1);
  const [selecionados, setSelecionados] = useState<Set<string>>(new Set());
  const [manifestOpen, setManifestOpen] = useState(false);
  const [selectedDoc, setSelectedDoc] =
    useState<ReceivedDocumentListItem | null>(null);
  const [syncOpen, setSyncOpen] = useState(false);
  const [baixando, setBaixando] = useState<string | null>(null);
  const xmlInputRef = useRef<HTMLInputElement | null>(null);

  // Busca feita no servidor, com um respiro para não consultar a cada tecla.
  useEffect(() => {
    const timer = window.setTimeout(() => setBuscaAplicada(busca.trim()), 350);
    return () => window.clearTimeout(timer);
  }, [busca]);

  // Filtro mudou: volta para a 1ª página e limpa a seleção.
  useEffect(() => {
    setPage(1);
    setSelecionados(new Set());
  }, [
    filtros.categoria,
    filtros.status,
    filtros.pageSize,
    periodo.from,
    periodo.to,
    buscaAplicada,
  ]);

  const categoria =
    CATEGORIAS.find((c) => c.key === filtros.categoria) ?? CATEGORIAS[0];
  const periodoValido =
    !periodo.from || !periodo.to || periodo.from <= periodo.to;

  const query = useQuery({
    queryKey: ["received-documents", filtros, periodo, buscaAplicada, page],
    queryFn: () =>
      listReceivedDocuments({
        categoria: filtros.categoria,
        status: filtros.status || undefined,
        search: buscaAplicada || undefined,
        from: periodo.from
          ? new Date(`${periodo.from}T00:00:00`).toISOString()
          : undefined,
        to: periodo.to
          ? new Date(`${periodo.to}T23:59:59`).toISOString()
          : undefined,
        limit: filtros.pageSize,
        offset: (page - 1) * filtros.pageSize,
      }),
    enabled: periodoValido,
    placeholderData: keepPreviousData,
  });

  const items = useMemo(() => query.data?.items ?? [], [query.data]);
  const total = query.data?.total ?? 0;
  const porCategoria = query.data?.porCategoria;
  const colunas = COLUNAS_VALOR[categoria.key];
  const abas = CATEGORIAS.filter(
    (c) => c.key !== "OUTROS" || (porCategoria?.OUTROS ?? 0) > 0,
  );
  const temServico = categoria.key === "SERVICO";
  const temCfop = categoria.key === "MERCADORIA";

  const atualizar = (patch: Partial<Filtros>): void =>
    setFiltros((atual) => ({ ...atual, ...patch }));

  const todosDaPagina =
    items.length > 0 && items.every((d) => selecionados.has(d.id));
  function alternarTodos(): void {
    setSelecionados((atual) => {
      const novo = new Set(atual);
      if (todosDaPagina) items.forEach((d) => novo.delete(d.id));
      else items.forEach((d) => novo.add(d.id));
      return novo;
    });
  }
  function alternar(id: string): void {
    setSelecionados((atual) => {
      const novo = new Set(atual);
      if (novo.has(id)) novo.delete(id);
      else novo.add(id);
      return novo;
    });
  }

  async function executar(
    chave: string,
    acao: () => Promise<void>,
  ): Promise<void> {
    setBaixando(chave);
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

  function baixarLote(conteudo: ConteudoLote): void {
    void executar(`lote-${conteudo}`, async () => {
      await baixarRecebidosLote(Array.from(selecionados), conteudo);
      toast.success(`${selecionados.size} nota(s) no .zip.`);
    });
  }

  const importMutation = useMutation({
    mutationFn: async (files: FileList) => {
      const xmlFiles = Array.from(files).filter((file) =>
        file.name.toLowerCase().endsWith(".xml"),
      );
      if (xmlFiles.length === 0)
        throw new Error("Selecione ao menos um arquivo .xml.");
      const arquivos = await Promise.all(
        xmlFiles.map(async (file) => ({
          nome: file.name,
          xmlBase64: await fileToBase64(file),
        })),
      );
      return importarXmlRecebido({ arquivos });
    },
    onSuccess: (result) => {
      toast.success(
        `Importação concluída: ${result.importados} novo${result.importados !== 1 ? "s" : ""}, ${result.duplicados} duplicado${result.duplicados !== 1 ? "s" : ""}, ${result.falhas.length} falha${result.falhas.length !== 1 ? "s" : ""}.`,
      );
      if (result.avisos.length > 0) {
        toast.warning(
          `${result.avisos.length} XML com aviso de CNPJ destinatário.`,
        );
      }
      if (result.falhas.length > 0) {
        toast.error(
          result.falhas
            .slice(0, 3)
            .map((f) => `${f.nome}: ${f.erro}`)
            .join("\n"),
        );
      }
      void queryClient.invalidateQueries({ queryKey: ["received-documents"] });
      if (xmlInputRef.current) xmlInputRef.current.value = "";
    },
    onError: (err) => {
      toast.error(
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Falha ao importar XML.",
      );
      if (xmlInputRef.current) xmlInputRef.current.value = "";
    },
  });

  const somaPagina = (key: keyof ValoresDocumento | "valorTotal"): string => {
    const centavos = items.reduce((acc, d) => {
      const valor =
        key === "valorTotal" ? d.valorTotal : (d.valores[key] as string | null);
      return acc + (valor ? Math.round(Number(valor) * 100) : 0);
    }, 0);
    return (centavos / 100).toFixed(2);
  };

  const filtrando = !!(
    buscaAplicada ||
    filtros.status ||
    periodo.from ||
    periodo.to
  );

  return (
    <PageContainer maxWidth="full">
      <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-foreground">
            Notas recebidas
          </h1>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Documentos emitidos contra o CNPJ desta empresa: NF-e de mercadoria
            e CT-e pela SEFAZ, NFS-e de serviços tomados pelo Portal Nacional.
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <input
            ref={xmlInputRef}
            type="file"
            accept=".xml,text/xml,application/xml"
            multiple
            className="hidden"
            onChange={(event) => {
              const files = event.target.files;
              if (files && files.length > 0) importMutation.mutate(files);
            }}
          />
          <Button
            variant="outline"
            size="sm"
            onClick={() => xmlInputRef.current?.click()}
            disabled={importMutation.isPending}
          >
            {importMutation.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Upload className="h-4 w-4" />
            )}
            Importar XML
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void query.refetch()}
            disabled={query.isFetching}
            title="Recarregar a lista"
          >
            <RefreshCw
              className={cn("h-4 w-4", query.isFetching && "animate-spin")}
            />
          </Button>
          <Dialog open={syncOpen} onOpenChange={setSyncOpen}>
            <DialogTrigger asChild>
              <Button variant="primary" size="sm" className="gap-2">
                <ArrowDownLeft className="h-4 w-4" />
                Buscar notas
              </Button>
            </DialogTrigger>
            <SyncDialogContent
              onClose={() => setSyncOpen(false)}
              onSynced={() => {
                void queryClient.invalidateQueries({
                  queryKey: ["received-documents"],
                });
                setSyncOpen(false);
              }}
            />
          </Dialog>
        </div>
      </header>

      {/* Uma aba por tipo de documento, com a quantidade que passa pelos filtros. */}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {abas.map((aba) => {
          const ativa = aba.key === categoria.key;
          return (
            <button
              key={aba.key}
              type="button"
              onClick={() => atualizar({ categoria: aba.key })}
              aria-pressed={ativa}
              className={cn(
                "flex items-center gap-3 rounded-lg border bg-card p-4 text-left shadow-card transition-colors",
                ativa
                  ? "border-primary ring-1 ring-primary"
                  : "border-border hover:border-primary/40",
              )}
            >
              <IconBox tone={aba.tone} icon={aba.icon} />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold text-foreground">
                  {aba.label}
                </span>
                <span className="block text-xs text-muted-foreground">
                  {aba.descricao}
                </span>
              </span>
              <span className="font-display text-xl font-bold tabular-nums text-foreground">
                {porCategoria
                  ? porCategoria[aba.key].toLocaleString("pt-BR")
                  : "—"}
              </span>
            </button>
          );
        })}
      </div>

      <Card className="overflow-visible border">
        {/* Barra de ferramentas */}
        <div className="flex flex-wrap items-center gap-2 p-4">
          <div className="flex flex-wrap items-center gap-0.5">
            <Pilula
              label="Todos"
              ativa={!filtros.status}
              onClick={() => atualizar({ status: "" })}
            />
            {(Object.keys(STATUS_LABEL) as ReceivedDocumentStatus[]).map(
              (status) => (
                <Pilula
                  key={status}
                  label={STATUS_LABEL[status]}
                  ativa={filtros.status === status}
                  onClick={() => atualizar({ status })}
                />
              ),
            )}
          </div>

          <div className="relative min-w-[240px] flex-1">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              placeholder="Emitente, CNPJ, número ou chave de acesso..."
              className="h-9 pl-9 pr-8 text-sm"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
            />
            {busca && (
              <button
                type="button"
                onClick={() => setBusca("")}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
                aria-label="Limpar pesquisa"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5 rounded-lg border border-border px-2 py-1">
            <input
              type="date"
              aria-label="Emissão de"
              value={periodo.from}
              onChange={(e) =>
                setPeriodo((p) => ({ ...p, from: e.target.value }))
              }
              className="h-7 bg-transparent text-xs text-foreground outline-none"
            />
            <span className="text-xs text-muted-foreground">até</span>
            <input
              type="date"
              aria-label="Emissão até"
              value={periodo.to}
              onChange={(e) =>
                setPeriodo((p) => ({ ...p, to: e.target.value }))
              }
              className="h-7 bg-transparent text-xs text-foreground outline-none"
            />
            {(periodo.from || periodo.to) && (
              <button
                type="button"
                onClick={() => setPeriodo({ from: "", to: "" })}
                className="rounded p-0.5 text-muted-foreground hover:text-foreground"
                aria-label="Limpar período"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Ações em lote */}
        {selecionados.size > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-y border-primary/20 bg-primary-soft px-4 py-2 text-xs">
            <span className="font-semibold text-primary">
              {selecionados.size.toLocaleString("pt-BR")} selecionada(s)
            </span>
            <span className="text-muted-foreground">Baixar em .zip:</span>
            <LoteBotao
              label="XML"
              carregando={baixando === "lote-xml"}
              onClick={() => baixarLote("xml")}
            />
            {categoria.pdf && (
              <>
                <LoteBotao
                  label={categoria.pdf}
                  carregando={baixando === "lote-pdf"}
                  onClick={() => baixarLote("pdf")}
                />
                <LoteBotao
                  label={`XML + ${categoria.pdf}`}
                  carregando={baixando === "lote-ambos"}
                  onClick={() => baixarLote("ambos")}
                />
              </>
            )}
            <button
              type="button"
              onClick={() => setSelecionados(new Set())}
              className="ml-auto font-medium text-muted-foreground hover:text-foreground"
            >
              Limpar seleção
            </button>
          </div>
        )}

        {!periodoValido ? (
          <Vazio
            icon={AlertCircle}
            texto="A data inicial não pode ser depois da final."
          />
        ) : query.isLoading ? (
          <div className="flex items-center justify-center gap-2 p-12 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            Carregando notas recebidas...
          </div>
        ) : query.isError ? (
          <Vazio
            icon={AlertCircle}
            texto={
              query.error instanceof Error
                ? query.error.message
                : "Erro ao carregar notas recebidas."
            }
            acao={
              <Button
                variant="outline"
                size="sm"
                onClick={() => void query.refetch()}
              >
                Tentar de novo
              </Button>
            }
          />
        ) : items.length === 0 ? (
          <Vazio
            icon={Inbox}
            texto={
              filtrando
                ? "Nenhuma nota encontrada com esses filtros."
                : `Nenhuma nota de ${categoria.label.toLowerCase()} recebida ainda.`
            }
            acao={
              filtrando ? undefined : (
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => setSyncOpen(true)}
                  className="gap-2"
                >
                  <ArrowDownLeft className="h-4 w-4" />
                  Buscar notas
                </Button>
              )
            }
          />
        ) : (
          <>
            <div
              className={cn(
                "overflow-x-auto",
                query.isFetching && "opacity-60",
              )}
            >
              <table className="w-full min-w-max text-[13px]">
                <thead>
                  <tr className="border-b border-border bg-muted/50 text-[11px] uppercase tracking-wider text-muted-foreground">
                    <th className="w-10 px-4 py-2.5">
                      <input
                        type="checkbox"
                        className="h-4 w-4 rounded border-border align-middle"
                        checked={todosDaPagina}
                        onChange={alternarTodos}
                        aria-label="Selecionar as notas desta página"
                      />
                    </th>
                    <Th>Emissão</Th>
                    <Th>Nº / Série</Th>
                    <Th>{categoria.emitente}</Th>
                    {temServico && <Th>Serviço</Th>}
                    {temCfop && <Th>CFOP</Th>}
                    {colunas.map((coluna) => (
                      <Th key={coluna.key} direita>
                        {coluna.label}
                      </Th>
                    ))}
                    {temServico && <Th>ISS retido</Th>}
                    <Th direita>Total</Th>
                    <Th>Status</Th>
                    <Th direita>Arquivos</Th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {items.map((doc) => (
                    <tr
                      key={doc.id}
                      className={cn(
                        "cursor-pointer transition-colors hover:bg-muted/40",
                        selecionados.has(doc.id) && "bg-primary-soft/40",
                      )}
                      onClick={() =>
                        navigate({
                          to: "/fiscal/recebidos/$id",
                          params: { id: doc.id },
                        })
                      }
                    >
                      <td
                        className="px-4 py-2.5"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="checkbox"
                          className="h-4 w-4 rounded border-border align-middle"
                          checked={selecionados.has(doc.id)}
                          onChange={() => alternar(doc.id)}
                          aria-label={`Selecionar nota ${doc.numero ?? ""}`}
                        />
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-muted-foreground">
                        {new Date(doc.dhEmissao).toLocaleDateString("pt-BR")}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5">
                        <span className="font-mono text-[12px] font-semibold text-accent">
                          {doc.numero ?? "—"}
                        </span>
                        {doc.serie && (
                          <span className="text-muted-foreground">
                            {" "}
                            / {doc.serie}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2.5">
                        <div
                          className="max-w-[280px] truncate font-medium text-foreground"
                          title={doc.emitenteNome}
                        >
                          {doc.emitenteNome}
                        </div>
                        <div className="font-mono text-[11px] text-muted-foreground">
                          {formatCnpj(doc.emitenteCnpj)}
                          {doc.emitenteUf && ` · ${doc.emitenteUf}`}
                        </div>
                      </td>
                      {temServico && (
                        <td className="px-4 py-2.5">
                          <div
                            className="max-w-[240px] truncate text-foreground"
                            title={doc.valores.descricaoServico ?? undefined}
                          >
                            {doc.valores.descricaoServico ?? "—"}
                          </div>
                          {doc.valores.municipioServico && (
                            <div className="text-[11px] text-muted-foreground">
                              {doc.valores.municipioServico}
                            </div>
                          )}
                        </td>
                      )}
                      {temCfop && (
                        <td className="whitespace-nowrap px-4 py-2.5 font-mono text-[12px] text-muted-foreground">
                          {doc.valores.cfops ?? "—"}
                        </td>
                      )}
                      {colunas.map((coluna) => (
                        <td
                          key={coluna.key}
                          className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums"
                        >
                          <Valor
                            valor={doc.valores[coluna.key] as string | null}
                          />
                        </td>
                      ))}
                      {temServico && (
                        <td className="px-4 py-2.5">
                          {doc.valores.issRetido === null ? (
                            <span className="text-muted-foreground/60">—</span>
                          ) : (
                            <Selo
                              tone={
                                doc.valores.issRetido ? "warning" : "neutral"
                              }
                            >
                              {doc.valores.issRetido ? "Retido" : "Não retido"}
                            </Selo>
                          )}
                        </td>
                      )}
                      <td className="whitespace-nowrap px-4 py-2.5 text-right font-semibold tabular-nums text-foreground">
                        {formatMoney(doc.valorTotal)}
                      </td>
                      <td className="px-4 py-2.5">
                        <Selo tone={STATUS_TONE[doc.status]}>
                          {STATUS_LABEL[doc.status]}
                        </Selo>
                      </td>
                      <td
                        className="px-4 py-2.5"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <Arquivos
                          doc={doc}
                          pdf={categoria.pdf}
                          baixando={baixando}
                          onXml={() =>
                            void executar(`xml-${doc.id}`, () =>
                              baixarXmlRecebido(doc.id),
                            )
                          }
                          onPdf={() =>
                            void executar(`pdf-${doc.id}`, () =>
                              abrirPdfRecebido(doc.id),
                            )
                          }
                          onManifestar={() => {
                            setSelectedDoc(doc);
                            setManifestOpen(true);
                          }}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
                {items.length > 1 && colunas.length > 0 && (
                  <tfoot>
                    <tr className="border-t-2 border-border bg-muted/40 font-semibold">
                      <td
                        colSpan={4 + (temServico || temCfop ? 1 : 0)}
                        className="px-4 py-2.5 text-xs uppercase tracking-wider text-muted-foreground"
                      >
                        Soma das {items.length} notas desta página
                      </td>
                      {colunas.map((coluna) => (
                        <td
                          key={coluna.key}
                          className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums"
                        >
                          {formatMoney(somaPagina(coluna.key))}
                        </td>
                      ))}
                      {temServico && <td />}
                      <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums">
                        {formatMoney(somaPagina("valorTotal"))}
                      </td>
                      <td colSpan={2} />
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
            <ReportPager
              total={total}
              page={page}
              pageSize={filtros.pageSize}
              sizes={PAGE_SIZES}
              onPageChange={setPage}
              onPageSizeChange={(size) => atualizar({ pageSize: size })}
            />
          </>
        )}
      </Card>

      <ManifestDialog
        open={manifestOpen}
        onClose={() => setManifestOpen(false)}
        document={selectedDoc as ReceivedDocument | null}
      />
    </PageContainer>
  );
}

// ---------------------------------------------------------------------------
// Peças da tela
// ---------------------------------------------------------------------------

function Th({
  children,
  direita,
}: {
  children: React.ReactNode;
  direita?: boolean;
}): React.ReactElement {
  return (
    <th
      scope="col"
      className={cn(
        "whitespace-nowrap px-4 py-2.5 font-semibold",
        direita ? "text-right" : "text-left",
      )}
    >
      {children}
    </th>
  );
}

function Valor({ valor }: { valor: string | null }): React.ReactElement {
  if (valor === null)
    return <span className="text-muted-foreground/60">—</span>;
  return (
    <span className={cn(Number(valor) === 0 && "text-muted-foreground")}>
      {formatMoney(valor)}
    </span>
  );
}

function Selo({
  tone,
  children,
}: {
  tone: Tone;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold",
        TONE_CLASSES[tone],
      )}
    >
      <span className="text-[7px] leading-none">●</span>
      {children}
    </span>
  );
}

function Pilula({
  label,
  ativa,
  onClick,
}: {
  label: string;
  ativa: boolean;
  onClick: () => void;
}): React.ReactElement {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={ativa}
      className={cn(
        "inline-flex h-8 items-center rounded-lg px-2.5 text-xs transition-colors",
        ativa
          ? "bg-muted font-semibold text-foreground"
          : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
      )}
    >
      {label}
    </button>
  );
}

function LoteBotao({
  label,
  carregando,
  onClick,
}: {
  label: string;
  carregando: boolean;
  onClick: () => void;
}): React.ReactElement {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={carregando}
      className="inline-flex items-center gap-1 rounded-md border border-primary/30 bg-background px-2 py-1 font-medium text-primary hover:bg-primary/10 disabled:opacity-60"
    >
      {carregando ? (
        <Loader2 className="h-3 w-3 animate-spin" />
      ) : (
        <Download className="h-3 w-3" />
      )}
      {label}
    </button>
  );
}

/** XML e PDF da nota (desabilitados enquanto só há o resumo da SEFAZ) e a manifestação. */
function Arquivos({
  doc,
  pdf,
  baixando,
  onXml,
  onPdf,
  onManifestar,
}: {
  doc: ReceivedDocumentListItem;
  pdf: string | null;
  baixando: string | null;
  onXml: () => void;
  onPdf: () => void;
  onManifestar: () => void;
}): React.ReactElement {
  const semXml = !doc.temXmlCompleto;
  const dica = semXml
    ? "Só temos o resumo da SEFAZ: manifeste a ciência para liberar o XML completo."
    : undefined;
  return (
    <div className="flex items-center justify-end gap-1">
      <IconeBotao
        label="XML"
        title={dica ?? "Baixar o XML"}
        disabled={semXml}
        carregando={baixando === `xml-${doc.id}`}
        icon={FileCode2}
        onClick={onXml}
      />
      {pdf && TEM_PDF.has(doc.tipo) && (
        <IconeBotao
          label={pdf}
          title={dica ?? `Abrir o ${pdf}`}
          disabled={semXml}
          carregando={baixando === `pdf-${doc.id}`}
          icon={FileText}
          onClick={onPdf}
        />
      )}
      {doc.tipo === "NFE_55" && (
        <IconeBotao
          label="Manifestar"
          title="Manifestar o destinatário"
          icon={MoreHorizontal}
          onClick={onManifestar}
        />
      )}
    </div>
  );
}

function IconeBotao({
  label,
  title,
  icon: Icone,
  disabled,
  carregando,
  onClick,
}: {
  label: string;
  title: string;
  icon: React.ComponentType<{ className?: string }>;
  disabled?: boolean;
  carregando?: boolean;
  onClick: () => void;
}): React.ReactElement {
  return (
    <button
      type="button"
      title={title}
      disabled={disabled || carregando}
      onClick={onClick}
      className="inline-flex h-7 items-center gap-1 rounded-md border border-border px-2 text-[11px] font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
    >
      {carregando ? (
        <Loader2 className="h-3 w-3 animate-spin" />
      ) : (
        <Icone className="h-3 w-3" />
      )}
      {label}
    </button>
  );
}

function Vazio({
  icon: Icone,
  texto,
  acao,
}: {
  icon: React.ComponentType<{ className?: string }>;
  texto: string;
  acao?: React.ReactNode;
}): React.ReactElement {
  return (
    <div className="flex flex-col items-center gap-3 px-4 py-14 text-center text-sm text-muted-foreground">
      <Icone className="h-9 w-9 text-muted-foreground/50" />
      <p>{texto}</p>
      {acao}
    </div>
  );
}

function formatCnpj(cnpj: string): string {
  const d = cnpj.replace(/\D/g, "");
  if (d.length !== 14) return cnpj;
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
}

const FONTE_LABEL: Record<FonteRecepcao, string> = {
  nfe: "NF-e (SEFAZ)",
  nfse: "NFS-e tomadas (Portal Nacional)",
};

const OrigemLabel: Record<string, string> = {
  sefaz_distribuicao: "SEFAZ",
  adn_nfse: "Portal Nacional",
  focus_nfsen: "Focus NFS-e",
  upload_xml: "Upload XML",
  upload_pdf: "Upload PDF",
};

function SyncDialogContent({
  onClose,
  onSynced,
}: {
  onClose: () => void;
  onSynced: () => void;
}): React.ReactElement {
  const [certificateVaultRef, setCertificateVaultRef] = useState("");
  const [resetCursor, setResetCursor] = useState(false);
  const [fontes, setFontes] = useState<FonteRecepcao[]>(["nfe", "nfse"]);
  const certificatesQuery = useQuery({
    queryKey: ["certificates"],
    queryFn: listCertificates,
  });
  const ativos = certificatesQuery.data?.filter((c) => c.active) ?? [];

  const mutation = useMutation({
    mutationFn: () =>
      syncRecebidos({
        certificateVaultRef,
        maxIterations: 10,
        resetCursor,
        fontes,
      }),
    onSuccess: (result) => {
      // Uma mensagem por fonte: a SEFAZ pode estar em pausa e o Portal Nacional ter notas.
      for (const fonte of result.fontes ?? []) {
        const texto = `${FONTE_LABEL[fonte.fonte]}: ${fonte.mensagem}`;
        if (fonte.erro) toast.error(texto, { duration: 10_000 });
        else if (!fonte.consultada) toast.info(texto, { duration: 8_000 });
        else toast.success(texto);
      }
      onSynced();
    },
    onError: (err) => {
      toast.error(
        err instanceof ApiError ? err.message : "Falha ao sincronizar.",
      );
    },
  });

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!certificateVaultRef) {
      toast.error("Selecione o certificado A1 antes de sincronizar.");
      return;
    }
    mutation.mutate();
  }

  return (
    <DialogContent>
      <DialogHeader>
        <DialogTitle>Buscar notas recebidas</DialogTitle>
        <DialogDescription>
          Consulta agora, com o certificado A1 da empresa, as NF-e emitidas
          contra o CNPJ (SEFAZ, Distribuição DF-e) e as NFS-e tomadas (Portal
          Nacional). Quando a SEFAZ responde que não há nada novo, ela só aceita
          outra consulta 1 hora depois.
        </DialogDescription>
      </DialogHeader>

      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-2">
          <Label className="text-xs">
            Certificado A1 <span className="text-destructive">*</span>
          </Label>
          <Select
            value={certificateVaultRef}
            onChange={(e) => setCertificateVaultRef(e.target.value)}
          >
            <option value="">Selecione o certificado…</option>
            {ativos.map((c) => (
              <option key={c.id} value={c.id}>
                {c.alias} (vence{" "}
                {new Date(c.validTo).toLocaleDateString("pt-BR")})
              </option>
            ))}
          </Select>
          {ativos.length === 0 && (
            <p className="text-xs text-destructive">
              Nenhum certificado A1 ativo. Cadastre um antes.
            </p>
          )}
        </div>

        <div className="space-y-2">
          <Label className="text-xs">Fontes</Label>
          {(["nfe", "nfse"] as const).map((fonte) => (
            <label key={fonte} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="h-4 w-4 rounded border-border"
                checked={fontes.includes(fonte)}
                onChange={(e) =>
                  setFontes((atual) =>
                    e.target.checked
                      ? [...atual, fonte]
                      : atual.filter((f) => f !== fonte),
                  )
                }
              />
              {FONTE_LABEL[fonte]}
            </label>
          ))}
        </div>

        <label className="flex items-start gap-2 rounded-md border border-border p-3 text-sm">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 rounded border-border"
            checked={resetCursor}
            onChange={(e) => setResetCursor(e.target.checked)}
          />
          <span>
            <span className="font-medium text-foreground">
              Reconsultar do zero
            </span>
            <span className="block text-xs text-muted-foreground">
              Reinicia o NSU para 0 e baixa de novo tudo o que a fonte ainda
              guarda (a SEFAZ mantém cerca de 3 meses). Notas já gravadas não
              duplicam.
            </span>
          </span>
        </label>

        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            type="submit"
            variant="primary"
            disabled={
              mutation.isPending ||
              !certificateVaultRef ||
              ativos.length === 0 ||
              fontes.length === 0
            }
          >
            {mutation.isPending ? (
              <>
                <Loader2 className="animate-spin" />
                Buscando…
              </>
            ) : (
              "Buscar agora"
            )}
          </Button>
        </div>
      </form>
    </DialogContent>
  );
}
