import { ShieldAlert, ShieldCheck, ShieldQuestion } from 'lucide-react';
import { useI18n } from '../lib/i18n';

export function VerdictBadge({ verdict }: { verdict?: string }) {
  const { t } = useI18n();
  const v = (verdict || 'skim').toLowerCase();
  if (v === 'must_read') {
    return (
      <span className="inline-flex items-center rounded border border-sem-green/25 bg-sem-green/[0.08] px-1.5 py-0.5 text-[11px] font-medium leading-none text-sem-green">
        {t('badge.verdict.must_read')}
      </span>
    );
  }
  if (v === 'skip') {
    return (
      <span className="inline-flex items-center rounded border border-sem-red/25 bg-sem-red/[0.08] px-1.5 py-0.5 text-[11px] font-medium leading-none text-sem-red">
        {t('badge.verdict.skip')}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded border border-sem-amber/25 bg-sem-amber/[0.08] px-1.5 py-0.5 text-[11px] font-medium leading-none text-sem-amber">
      {t('badge.verdict.skim')}
    </span>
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
  return (
    <span className="inline-flex items-center rounded border border-line bg-elevated px-1.5 py-0.5 text-[11px] font-medium leading-none text-muted">
      {label}
    </span>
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
    <span className="inline-flex items-center rounded border border-line bg-surface px-1.5 py-0.5 text-[11px] font-medium leading-none text-ink">
      {label}
    </span>
  );
}

export function SecurityBadge({ riskLevel, hasSkillMd }: { riskLevel?: string; hasSkillMd?: boolean }) {
  const { t } = useI18n();
  const r = (riskLevel || 'low').toLowerCase();
  if (r === 'high') {
    return (
      <span className="inline-flex items-center gap-1 rounded border border-sem-red/30 bg-sem-red/[0.08] px-1.5 py-0.5 text-[11px] font-medium leading-none text-sem-red">
        <ShieldAlert className="h-3 w-3" />
        <span>{t('badge.risk.high')}</span>
        {hasSkillMd && <span className="font-mono text-[10px]">SKILL.md</span>}
      </span>
    );
  }
  if (r === 'medium') {
    return (
      <span className="inline-flex items-center gap-1 rounded border border-sem-amber/30 bg-sem-amber/[0.08] px-1.5 py-0.5 text-[11px] font-medium leading-none text-sem-amber">
        <ShieldQuestion className="h-3 w-3" />
        <span>{t('badge.risk.medium')}</span>
        {hasSkillMd && <span className="font-mono text-[10px]">SKILL.md</span>}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded border border-sem-green/25 bg-sem-green/[0.07] px-1.5 py-0.5 text-[11px] font-medium leading-none text-sem-green">
      <ShieldCheck className="h-3 w-3" />
      <span>{hasSkillMd ? t('badge.risk.skillVerified') : t('badge.risk.low')}</span>
    </span>
  );
}

export function ScoreDial({ score }: { score?: number }) {
  const { t } = useI18n();
  const val = typeof score === 'number' ? score : 0;
  const tone =
    val >= 80
      ? 'border-sem-green/30 bg-sem-green/[0.07] text-sem-green'
      : val >= 55
        ? 'border-sem-amber/30 bg-sem-amber/[0.07] text-sem-amber'
        : 'border-sem-red/30 bg-sem-red/[0.07] text-sem-red';

  return (
    <div
      className={`flex h-11 w-11 shrink-0 flex-col items-center justify-center rounded-lg border font-mono tabular-nums ${tone}`}
      title={t('badge.scoreTitle', { score: val })}
    >
      <span className="text-sm font-semibold leading-none">{val}</span>
      <span className="mt-0.5 text-[10px] opacity-65">/100</span>
    </div>
  );
}
