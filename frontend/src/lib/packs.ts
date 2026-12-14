import type { Locale } from './i18n';

export interface StarterPackMeta {
  code: string;
  label: Record<Locale, string>;
  shortLabel: Record<Locale, string>;
  description: Record<Locale, string>;
}

export const STARTER_PACKS: StarterPackMeta[] = [
  {
    code: 'ai_agent',
    label: {
      'zh-CN': 'AI 智能体与技能',
      en: 'AI Agent & Skill',
    },
    shortLabel: {
      'zh-CN': '智能体与技能',
      en: 'AI Agent & Skill',
    },
    description: {
      'zh-CN': '追踪 Agent 框架、SKILL.md 技能生态与 Harness 工程工具链的官方发布与实践。',
      en: 'Official releases and practical patterns for AI Agents, SKILL.md ecosystems, and developer harnesses.',
    },
  },
  {
    code: 'ai_engineering',
    label: {
      'zh-CN': 'AI 工程前沿',
      en: 'AI Engineering',
    },
    shortLabel: {
      'zh-CN': 'AI 工程前沿',
      en: 'AI Engineering',
    },
    description: {
      'zh-CN': '一线 AI 实验室博客、HF 每日论文、上下文工程与生产级 LLM 系统架构文章。',
      en: 'Frontier AI lab blogs, HF Daily Papers, context engineering, and production LLM systems.',
    },
  },
  {
    code: 'oss_design',
    label: {
      'zh-CN': '开源新品与讨论',
      en: 'Show HN & OSS',
    },
    shortLabel: {
      'zh-CN': '开源新品与讨论',
      en: 'Show HN & OSS',
    },
    description: {
      'zh-CN': '精选 Show HN 高热发布、独立开发者工具与优秀开源软件的交互与架构设计。',
      en: 'Curated Show HN launches, indie developer tools, and standout open-source software design.',
    },
  },
];

export function getPackLabel(code: string, locale: Locale = 'zh-CN', fallback?: string): string {
  const found = STARTER_PACKS.find((p) => p.code === code);
  if (found) return found.label[locale];
  return fallback || code;
}

export function getPackShortLabel(
  code: string,
  locale: Locale = 'zh-CN',
  fallback?: string
): string {
  const found = STARTER_PACKS.find((p) => p.code === code);
  if (found) return found.shortLabel[locale];
  return fallback || code;
}

export function getPackDescription(
  code: string,
  locale: Locale = 'zh-CN',
  fallback?: string
): string {
  const found = STARTER_PACKS.find((p) => p.code === code);
  if (found) return found.description[locale];
  return fallback || '';
}

export function formatRelativeDate(iso?: string | null, locale: Locale = 'zh-CN'): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const diffMs = Date.now() - date.getTime();
  const diffMin = Math.floor(diffMs / 60_000);
  if (locale === 'zh-CN') {
    if (diffMin < 1) return '刚刚';
    if (diffMin < 60) return `${diffMin} 分钟前`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `${diffHr} 小时前`;
    const diffDay = Math.floor(diffHr / 24);
    if (diffDay < 7) return `${diffDay} 天前`;
    return `${date.getMonth() + 1}月${date.getDate()}日`;
  }
  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d ago`;
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export function formatCompactRelativeDate(iso?: string | null, locale: Locale = 'zh-CN'): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const diffMs = Math.max(0, Date.now() - date.getTime());
  const diffMin = Math.floor(diffMs / 60_000);
  if (diffMin < 1) return locale === 'zh-CN' ? '刚刚' : 'now';
  if (diffMin < 60) return locale === 'zh-CN' ? `${diffMin}分钟前` : `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return locale === 'zh-CN' ? `${diffHr}小时前` : `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return locale === 'zh-CN' ? `${diffDay}天前` : `${diffDay}d ago`;
  if (locale === 'zh-CN') return `${date.getMonth() + 1}月${date.getDate()}日`;
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export function formatMonthDay(iso?: string | null, locale: Locale = 'zh-CN'): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  if (locale === 'zh-CN') {
    return `${date.getMonth() + 1}月${date.getDate()}日`;
  }
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export function formatDateTime(iso?: string | null, locale: Locale = 'zh-CN'): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  const hh = pad(date.getHours());
  const mm = pad(date.getMinutes());
  const sameYear = date.getFullYear() === new Date().getFullYear();

  if (locale === 'zh-CN') {
    if (sameYear) {
      return `${date.getMonth() + 1}月${date.getDate()}日 ${hh}:${mm}`;
    }
    return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${hh}:${mm}`;
  }

  const monthDay = date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
  return `${monthDay}, ${hh}:${mm}`;
}

export function formatShortDate(iso?: string | null, locale: Locale = 'zh-CN'): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(locale === 'zh-CN' ? 'zh-CN' : 'en-US');
}
