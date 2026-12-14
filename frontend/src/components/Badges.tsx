import { ShieldAlert, ShieldCheck, ShieldQuestion } from 'lucide-react';
import { useI18n } from '../lib/i18n';
import { cn } from '../lib/utils';
import { Badge, badgeVariants } from './ui';

const CHIP_CLASS = 'h-5 px-1.5 py-0 text-[11px] leading-none';

export function VerdictBadge({ verdict }: { verdict?: string }) {
  const { t } = useI18n();
  const v = (verdict || 'skim').toLowerCase();

  if (v === 'must_read') {
    return (
      <Badge variant="success" className={CHIP_CLASS}>
        {t('badge.verdict.must_read')}
      </Badge>
    );
  }
  if (v === 'skip') {
    return (
      <Badge variant="destructive" className={CHIP_CLASS}>
        {t('badge.verdict.skip')}
      </Badge>
    );
  }
  return (
    <Badge variant="warning" className={CHIP_CLASS}>
      {t('badge.verdict.skim')}
    </Badge>
  );
}

export function ProvenanceBadge({ provenance }: { provenance?: string }) {
  const { t } = useI18n();
  const key = (provenance || '').toLowerCase();
  const labels: Record<string, string> = {
    official: t('badge.provenance.official'),
    engineering_blog: t('badge.provenance.engineering_blog'),
    github_radar: t('badge.provenance.github_radar'),
    community: t('badge.provenance.community'),
    manual: t('badge.provenance.manual'),
  };
  const label = labels[key] || provenance || t('badge.provenance.default');

  if (key === 'official') {
    return (
      <Badge variant="info" className={CHIP_CLASS}>
        {label}
      </Badge>
    );
  }

  return (
    <Badge
      variant="secondary"
      className={cn(CHIP_CLASS, 'border-border/60 text-muted-foreground')}
    >
      {label}
    </Badge>
  );
}

export function ContentTypeBadge({ type }: { type?: string }) {
  const { t } = useI18n();
  const key = (type || '').toLowerCase();
  const labels: Record<string, string> = {
    skill: t('badge.type.skill'),
    harness: t('badge.type.harness'),
    agent: t('badge.type.agent'),
    repo: t('badge.type.repo'),
    article: t('badge.type.article'),
  };
  const label = labels[key] || type || t('badge.type.default');

  return (
    <Badge variant="outline" className={cn(CHIP_CLASS, 'bg-background/60 text-foreground')}>
      {label}
    </Badge>
  );
}

export function SecurityBadge({
  riskLevel,
  hasSkillMd,
}: {
  riskLevel?: string;
  hasSkillMd?: boolean;
}) {
  const { t } = useI18n();
  const r = (riskLevel || 'low').toLowerCase();

  if (r === 'high') {
    return (
      <Badge variant="destructive" className={CHIP_CLASS}>
        <ShieldAlert />
        <span>{t('badge.risk.high')}</span>
        {hasSkillMd && <span className="font-mono text-[10px] opacity-85">SKILL.md</span>}
      </Badge>
    );
  }
  if (r === 'medium') {
    return (
      <Badge variant="warning" className={CHIP_CLASS}>
        <ShieldQuestion />
        <span>{t('badge.risk.medium')}</span>
        {hasSkillMd && <span className="font-mono text-[10px] opacity-85">SKILL.md</span>}
      </Badge>
    );
  }
  return (
    <Badge variant="success" className={CHIP_CLASS}>
      <ShieldCheck />
      <span>{hasSkillMd ? t('badge.risk.skillVerified') : t('badge.risk.low')}</span>
    </Badge>
  );
}

export function ScoreDial({ score }: { score?: number }) {
  const { t } = useI18n();
  const val = typeof score === 'number' ? score : 0;
  const variant = val >= 80 ? 'success' : val >= 55 ? 'warning' : 'destructive';
  const title = t('badge.scoreTitle', { score: val });

  return (
    <div
      className={cn(
        badgeVariants({ variant }),
        'h-11 w-11 flex-col gap-0 rounded-lg px-0 py-0 font-mono tabular-nums',
      )}
      title={title}
      aria-label={title}
    >
      <span className="text-sm font-semibold leading-none">{val}</span>
      <span className="mt-0.5 text-[10px] font-medium leading-none opacity-70">/100</span>
    </div>
  );
}
