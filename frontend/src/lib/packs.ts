export interface StarterPackMeta {
  code: string;
  label: string;
  shortLabel: string;
}

export const STARTER_PACKS: StarterPackMeta[] = [
  { code: 'ai_agent', label: 'AI Agent / Skill / Harness', shortLabel: 'AI Agent & Skills' },
  { code: 'ai_engineering', label: 'AI Engineering', shortLabel: 'AI Engineering' },
  { code: 'oss_design', label: 'Show HN & OSS Design', shortLabel: 'Show HN & OSS' },
];

export function getPackLabel(code: string): string {
  return STARTER_PACKS.find((p) => p.code === code)?.label ?? code;
}

export function getPackShortLabel(code: string): string {
  return STARTER_PACKS.find((p) => p.code === code)?.shortLabel ?? code;
}

export function formatRelativeDate(iso?: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const diffMs = Date.now() - date.getTime();
  const diffMin = Math.floor(diffMs / 60_000);
  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d ago`;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
