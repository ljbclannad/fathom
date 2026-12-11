import { ShieldAlert, ShieldCheck, ShieldQuestion } from 'lucide-react';

export function VerdictBadge({ verdict }: { verdict?: string }) {
  const v = (verdict || 'skim').toLowerCase();
  if (v === 'must_read') {
    return (
      <span className="inline-flex items-center rounded-md border border-teal-600/30 bg-teal-500/10 px-2 py-0.5 text-xs font-medium text-teal-800 dark:text-teal-300">
        Must read
      </span>
    );
  }
  if (v === 'skip') {
    return (
      <span className="inline-flex items-center rounded-md border border-red-600/30 bg-red-500/10 px-2 py-0.5 text-xs font-medium text-red-700 dark:text-red-300">
        Skip
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-md border border-amber-600/30 bg-amber-500/10 px-2 py-0.5 text-xs font-medium text-amber-800 dark:text-amber-300">
      Skim
    </span>
  );
}

export function ProvenanceBadge({ provenance }: { provenance?: string }) {
  const labels: Record<string, string> = {
    official: 'Official',
    engineering_blog: 'Engineering blog',
    github_radar: 'GitHub radar',
    community: 'Community',
    manual: 'Manual ingest',
  };
  const label = labels[(provenance || '').toLowerCase()] || provenance || 'Signal';
  return (
    <span className="inline-flex items-center rounded-md border border-line bg-elevated px-2 py-0.5 text-xs font-medium text-muted">
      {label}
    </span>
  );
}

export function ContentTypeBadge({ type }: { type?: string }) {
  const labels: Record<string, string> = {
    skill: 'Skill',
    harness: 'Harness',
    agent: 'Agent',
    repo: 'OSS Repo',
    article: 'Article',
  };
  const label = labels[(type || '').toLowerCase()] || type || 'Item';
  return (
    <span className="inline-flex items-center rounded-md border border-line bg-surface px-2 py-0.5 font-mono text-[11px] font-medium text-ink">
      {label}
    </span>
  );
}

export function SecurityBadge({ riskLevel, hasSkillMd }: { riskLevel?: string; hasSkillMd?: boolean }) {
  const r = (riskLevel || 'low').toLowerCase();
  if (r === 'high') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-red-600/40 bg-red-500/10 px-2 py-0.5 text-xs font-medium text-red-700 dark:text-red-300">
        <ShieldAlert className="h-3.5 w-3.5" />
        High risk{hasSkillMd ? ' · SKILL.md' : ''}
      </span>
    );
  }
  if (r === 'medium') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-amber-600/40 bg-amber-500/10 px-2 py-0.5 text-xs font-medium text-amber-800 dark:text-amber-300">
        <ShieldQuestion className="h-3.5 w-3.5" />
        Medium risk{hasSkillMd ? ' · SKILL.md' : ''}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-emerald-600/25 bg-emerald-500/10 px-2 py-0.5 text-xs font-medium text-emerald-800 dark:text-emerald-300">
      <ShieldCheck className="h-3.5 w-3.5" />
      {hasSkillMd ? 'SKILL.md verified' : 'Low risk'}
    </span>
  );
}

export function ScoreDial({ score }: { score?: number }) {
  const val = typeof score === 'number' ? score : 0;
  const tone =
    val >= 80
      ? 'border-teal-600/40 text-teal-800 dark:text-teal-300 bg-teal-500/10'
      : val >= 55
        ? 'border-amber-600/35 text-amber-800 dark:text-amber-300 bg-amber-500/10'
        : 'border-red-600/35 text-red-700 dark:text-red-300 bg-red-500/10';

  return (
    <div
      className={`flex h-11 w-11 shrink-0 flex-col items-center justify-center rounded-lg border font-mono ${tone}`}
      title={`Verification score: ${val}/100`}
    >
      <span className="text-sm font-semibold leading-none">{val}</span>
      <span className="mt-0.5 text-[9px] opacity-70">/100</span>
    </div>
  );
}
