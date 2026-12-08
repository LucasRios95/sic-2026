import { Link } from '@tanstack/react-router';
import { ChevronRight } from 'lucide-react';

import { IconBox } from '@/features/reports/IconBox';
import { GROUPS, REPORTS } from '@/features/reports/reportCatalog';
import { PageContainer } from '@/shared/components/PageContainer';
import { PageHeader } from '@/shared/components/PageHeader';

/**
 * Hub de relatórios (como o de Relatórios do QualyMind): um card por relatório,
 * agrupado por assunto, cada grupo com a sua cor. O relatório abre em /reports/$type.
 */
export function ReportsHubPage(): React.ReactElement {
  return (
    <PageContainer maxWidth="wide">
      <PageHeader
        title="Relatórios"
        description="Consultas fiscais, comerciais e de estoque por período. Escolha um relatório para filtrar, imprimir e exportar."
      />

      {GROUPS.map((group) => {
        const relatorios = REPORTS.filter((report) => report.group === group.key);
        return (
          <section key={group.key} className="space-y-3">
            <div className="flex items-center gap-2.5">
              <IconBox tone={group.tone} icon={group.icon} className="h-8 w-8 rounded-lg [&>svg]:h-4 [&>svg]:w-4" />
              <div>
                <h2 className="text-sm font-semibold text-foreground">{group.label}</h2>
                <p className="text-xs text-muted-foreground">{group.description}</p>
              </div>
            </div>
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {relatorios.map((report) => (
                <Link
                  key={report.type}
                  to="/reports/$type"
                  params={{ type: report.type }}
                  className="group flex items-center gap-3 rounded-lg border border-border bg-card p-4 shadow-card transition-all hover:border-primary/40 hover:shadow-md"
                >
                  <IconBox tone={group.tone} icon={report.icon} />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-foreground">{report.label}</p>
                    <p className="mt-0.5 text-xs leading-snug text-muted-foreground">
                      {report.description}
                    </p>
                  </div>
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-primary" />
                </Link>
              ))}
            </div>
          </section>
        );
      })}
    </PageContainer>
  );
}
