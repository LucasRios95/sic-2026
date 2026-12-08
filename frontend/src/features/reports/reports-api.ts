import { useAuthStore } from '@/features/auth/auth-store';
import { api } from '@/lib/api';

function companyOrThrow(): string {
  const id = useAuthStore.getState().selectedCompanyId;
  if (!id) throw new Error('Empresa não selecionada');
  return id;
}

export type ReportType =
  | 'vendas-produto'
  | 'vendas-nota'
  | 'vendas-cliente'
  | 'notas-emitidas'
  | 'compras-nota'
  | 'compras-fornecedor'
  | 'compras-produto'
  | 'servicos-tomados'
  | 'estoque'
  | 'materia-prima'
  | 'faturamento'
  | 'apuracao'
  | 'entradas'
  | 'rankings';

export interface ReportResponse {
  type: ReportType;
  from: string;
  to: string;
  totals: Record<string, string | number>;
  rows: Array<Record<string, string | number | null>>;
}

export async function getReport(input: {
  type: ReportType;
  from: string;
  to: string;
}): Promise<ReportResponse> {
  const params = new URLSearchParams({ from: input.from, to: input.to });
  return api<ReportResponse>(`/reports/${input.type}?${params.toString()}`, {
    method: 'GET',
    companyId: companyOrThrow(),
  });
}
