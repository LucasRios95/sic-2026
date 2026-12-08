import { cn } from '@/lib/utils';

import { TONE_CLASSES, type Tone } from './reportCatalog';

/** Ícone em quadrado de cor suave (o `kpi-icon` do QualyMind). */
export function IconBox({
  tone,
  icon: Icone,
  className,
}: {
  tone: Tone;
  icon: React.ComponentType<{ className?: string }>;
  className?: string;
}): React.ReactElement {
  return (
    <span
      className={cn(
        'flex h-10 w-10 shrink-0 items-center justify-center rounded-xl',
        TONE_CLASSES[tone],
        className,
      )}
    >
      <Icone className="h-5 w-5" />
    </span>
  );
}
