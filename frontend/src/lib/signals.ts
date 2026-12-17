import type { Locale } from './i18n';
import type { ItemCard } from '../types';

const GITHUB_RELEASE_URL_RE = /github\.com\/([^/\s]+\/[^/\s]+)\/releases(?:\/|$)/i;
const NOISY_SOURCE_PREFIX_RE = /^(?:GitHub Radar|GitHub Topic|Releases|Show HN):\s*/i;
const TRAILING_UPVOTE_THRESHOLD_RE = /\s*\(Upvotes\s*>=\s*\d+\)\s*$/i;
const MIN_ONELINER_LENGTH = 12;
const MIN_LOCALIZED_SUMMARY_LENGTH = 8;
const CJK_CHAR_RE = /[\u4e00-\u9fff\u3400-\u4dbf]/g;
const LATIN_LETTER_RE = /[A-Za-z]/g;

const SOURCE_NAME_MAP: Record<string, { 'zh-CN': string; en: string }> = {
  'github radar: multi-agent coding & worktrees': {
    'zh-CN': '多智能体编程',
    en: 'Multi-Agent Coding',
  },
  'github radar: worktree coding agents': {
    'zh-CN': 'Worktree 编程智能体',
    en: 'Worktree Agents',
  },
  'github radar: agent orchestrators': {
    'zh-CN': '智能体编排',
    en: 'Agent Orchestrators',
  },
  'github radar: claude code & codex workspaces / tuis': {
    'zh-CN': 'Claude Code 生态',
    en: 'Claude Code & Codex TUIs',
  },
  'github topic: claude code & codex workspaces / tuis': {
    'zh-CN': 'Claude Code 生态',
    en: 'Claude Code & Codex TUIs',
  },
  'github topic: mcp-server': {
    'zh-CN': 'MCP 仓库',
    en: 'MCP Servers',
  },
  'github topic: agent-skills': {
    'zh-CN': 'Agent 技能',
    en: 'Agent Skills',
  },
  'github topic: agent-harness': {
    'zh-CN': 'Agent Harness',
    en: 'Agent Harness',
  },
  'github topic: coding-agent': {
    'zh-CN': '编程智能体',
    en: 'Coding Agents',
  },
  'fast-growing oss developer tools': {
    'zh-CN': '热门开源工具',
    en: 'Fast-Growing OSS',
  },
  'hugging face daily papers': {
    'zh-CN': 'HF 每日论文',
    en: 'HF Daily Papers',
  },
  'hugging face official blog': {
    'zh-CN': 'HF 官方博客',
    en: 'Hugging Face Blog',
  },
  'google deepmind blog': {
    'zh-CN': 'DeepMind 博客',
    en: 'DeepMind Blog',
  },
  'google developers ai / gemini blog': {
    'zh-CN': 'Google Gemini 博客',
    en: 'Google AI / Gemini',
  },
  'google research blog': {
    'zh-CN': 'Google Research',
    en: 'Google Research',
  },
  'openai news & research': {
    'zh-CN': 'OpenAI 官方',
    en: 'OpenAI News',
  },
  'anthropic engineering': {
    'zh-CN': 'Anthropic 工程',
    en: 'Anthropic Engineering',
  },
  'anthropic official repos & cookbooks': {
    'zh-CN': 'Anthropic 官方仓库',
    en: 'Anthropic Official',
  },
  'deepseek official repos & tech reports': {
    'zh-CN': 'DeepSeek 官方',
    en: 'DeepSeek Official',
  },
  'qwen official repos & tech reports': {
    'zh-CN': 'Qwen 通义官方',
    en: 'Qwen Official',
  },
  'hn ai engineering radar': {
    'zh-CN': 'HN AI 工程',
    en: 'HN AI Engineering',
  },
  'show hn engineering & tools': {
    'zh-CN': 'Show HN 开源',
    en: 'Show HN Tools',
  },
  'show hn: git worktree & agent workspaces': {
    'zh-CN': 'Show HN 工作区',
    en: 'Show HN Worktrees',
  },
  'show hn: coding agents & sandboxes': {
    'zh-CN': 'Show HN 编程智能体',
    en: 'Show HN Agents',
  },
  'show hn: claude code ecosystem & tools': {
    'zh-CN': 'Show HN Claude 生态',
    en: 'Show HN Claude',
  },
  'show hn: terminal & multi-agent orchestrators': {
    'zh-CN': 'Show HN 多智能体',
    en: 'Show HN Orchestrators',
  },
  'lobsters: ai & llms': {
    'zh-CN': 'Lobsters AI 讨论',
    en: 'Lobsters AI',
  },
  'lobsters: show (indie devtools & projects)': {
    'zh-CN': 'Lobsters 独立开源',
    en: 'Lobsters Show',
  },
  'lobsters: editors & ides': {
    'zh-CN': 'Lobsters 编辑器',
    en: 'Lobsters Editors',
  },
  'lobsters: programming & systems': {
    'zh-CN': 'Lobsters 编程系统',
    en: 'Lobsters Systems',
  },
  "simon willison's weblog": {
    'zh-CN': 'Simon Willison 博客',
    en: 'Simon Willison',
  },
  "lil'log (lilian weng)": {
    'zh-CN': 'Lilian Weng 博客',
    en: "Lil'Log",
  },
  'manual ingest': {
    'zh-CN': '手动收录',
    en: 'Manual Ingest',
  },
};

/**
 * Produces a calm, compact, localized source display label for list cards and sidebar trees.
 * Full source names remain available via tooltips.
 */
export function formatShortSourceName(
  sourceName?: string | null,
  lang: Locale = 'zh-CN'
): string {
  const raw = (sourceName || '').trim();
  if (!raw) return '';

  const normalized = raw.replace(TRAILING_UPVOTE_THRESHOLD_RE, '').trim();
  const key = normalized.toLowerCase();

  const exact = SOURCE_NAME_MAP[key];
  if (exact) {
    return exact[lang];
  }

  if (/^releases:\s*/i.test(normalized)) {
    return normalized.replace(/^releases:\s*/i, '').trim() || raw;
  }

  if (/^show hn:\s*/i.test(normalized)) {
    return lang === 'zh-CN'
      ? 'Show HN 开源'
      : `Show HN: ${normalized.replace(/^show hn:\s*/i, '').trim()}`;
  }

  const stripped = normalized.replace(NOISY_SOURCE_PREFIX_RE, '').trim();
  return stripped || raw;
}

/**
 * Formats large engagement counts compactly (e.g. 86406 -> "86.4k", 12000 -> "12k").
 */
export function formatCompactNumber(value: number): string {
  if (!Number.isFinite(value)) return '0';
  const abs = Math.abs(value);
  if (abs >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  }
  if (abs >= 1_000) {
    return `${(value / 1_000).toFixed(1).replace(/\.0$/, '')}k`;
  }
  return String(Math.round(value));
}

function decodeBasicHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");
}

const FENCED_CODE_BLOCK_RE = /(```[\s\S]*?```|~~~[\s\S]*?~~~)/g;
const INLINE_CODE_SPAN_RE = /(`[^`\n]+`)/g;
const HTML_TAG_RE = /<\/?[a-zA-Z][a-zA-Z0-9-]*(?:\s(?:[^>"']|"[^"]*"|'[^']*')*)?\/?>/g;
const GITHUB_REPO_FROM_URL_RE = /github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?(?:[/?#]|$)/i;
const VALID_REPO_FULL_NAME_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const BADGE_IMAGE_URL_RE =
  /(?:img\.shields\.io|shields\.io\/(?:badge|github)|badge\.svg(?:[?#]|$)|codecov\.io|gstatic\.com\/[^)\s]*boq-sdlc-agents-ui|codewiki\.google|static\.pepy\.tech\/badge|pepy\.tech\/badge|trendshift\.io\/api\/badge|badgen\.net|badge\.fury\.io|coveralls\.io\/repos|sonarcloud\.io\/api\/project_badges|github\.com\/[^/\s]+\/[^/\s]+\/(?:actions\/)?workflows\/[^)\s]+\/badge\.svg)/i;
const TAILWIND_DEBRIS_RE =
  /(?:^|\s)[a-zA-Z0-9:*_.\-[\]/#!&@()]*\]:[a-zA-Z0-9_\-[\]/.:#%!]+(?:\s+[a-zA-Z0-9:_\-[\]/.:#%!]+)*["']?\s*>/g;
const LEAKED_JSON_ATTR_DEBRIS_RE =
  /(?:[a-zA-Z0-9:*_.\-[\]/#!&@()]*\]:[a-zA-Z0-9_\-[\]/.:#%!]+["']?\s*>\s*)?[a-zA-Z0-9_\s./-]{0,80}<\/[a-zA-Z]+>[^\n]{0,140}","(?:children|isValid)":[\s\S]{0,8000}?\}["']\s*>/g;

export interface MarkdownExcerptContext {
  repoFullName?: string | null;
  defaultBranch?: string | null;
  canonicalUrl?: string | null;
}

function resolveGitHubRepoContext(
  context?: MarkdownExcerptContext
): { repoFullName: string; defaultBranch: string } | null {
  if (!context) return null;
  let repo = (context.repoFullName ?? '').trim().replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '');
  if (!VALID_REPO_FULL_NAME_RE.test(repo)) {
    const urlMatch = context.canonicalUrl ? GITHUB_REPO_FROM_URL_RE.exec(context.canonicalUrl) : null;
    repo = urlMatch ? urlMatch[1] : '';
  }
  if (!repo || !VALID_REPO_FULL_NAME_RE.test(repo)) {
    return null;
  }
  const branch = (context.defaultBranch ?? '').trim() || 'main';
  return { repoFullName: repo, defaultBranch: branch };
}

function isRelativeTarget(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('#') || trimmed.startsWith('//')) return false;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) return false;
  return true;
}

function splitMarkdownLinkTarget(rawTarget: string): { path: string; titleSuffix: string } {
  const trimmed = rawTarget.trim();
  if (trimmed.startsWith('<')) {
    const closeIdx = trimmed.indexOf('>');
    if (closeIdx > 1) {
      return {
        path: trimmed.slice(1, closeIdx).trim(),
        titleSuffix: trimmed.slice(closeIdx + 1),
      };
    }
  }
  const spaceIdx = trimmed.search(/\s/);
  if (spaceIdx > 0) {
    return {
      path: trimmed.slice(0, spaceIdx),
      titleSuffix: trimmed.slice(spaceIdx),
    };
  }
  return { path: trimmed, titleSuffix: '' };
}

function normalizeRelativeRepoPath(rawPath: string): string {
  return rawPath.trim().replace(/^(?:\.\/)+/, '').replace(/^\/+/, '');
}

function rewriteRelativeGitHubUrl(
  rawUrl: string,
  kind: 'blob' | 'raw',
  repoCtx: { repoFullName: string; defaultBranch: string }
): string {
  const cleanPath = normalizeRelativeRepoPath(rawUrl);
  if (!cleanPath) return rawUrl;
  if (kind === 'raw') {
    return `https://raw.githubusercontent.com/${repoCtx.repoFullName}/${repoCtx.defaultBranch}/${cleanPath}`;
  }
  return `https://github.com/${repoCtx.repoFullName}/blob/${repoCtx.defaultBranch}/${cleanPath}`;
}

function findHtmlTagEnd(html: string, startIdx: number, maxLen = 16_384): number {
  const limit = Math.min(html.length, startIdx + maxLen);
  let quote: '"' | "'" | null = null;
  for (let i = startIdx + 1; i < limit; i++) {
    const ch = html[i];
    if (quote !== null) {
      if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '>') {
      return i;
    }
  }
  return -1;
}

function removeHtmlTagsQuoteAware(input: string, replacement = ''): string {
  let out = '';
  let i = 0;
  const len = input.length;
  while (i < len) {
    const lt = input.indexOf('<', i);
    if (lt === -1) {
      out += input.slice(i);
      break;
    }
    out += input.slice(i, lt);
    const next = lt + 1 < len ? input[lt + 1] : '';
    const isTagStart =
      (next >= 'a' && next <= 'z') ||
      (next >= 'A' && next <= 'Z') ||
      next === '/' ||
      next === '!';
    if (isTagStart) {
      const end = findHtmlTagEnd(input, lt);
      if (end !== -1) {
        out += replacement;
        i = end + 1;
        continue;
      }
    }
    out += '<';
    i = lt + 1;
  }
  return out;
}

function cleanHtmlChunkOutsideCode(
  chunk: string,
  repoCtx: { repoFullName: string; defaultBranch: string } | null
): string {
  let text = chunk;

  // Avoid turning indented HTML lines (e.g. inside <div align="center">) into Markdown code blocks
  text = text.replace(/^[ \t]+(?=<[a-zA-Z!/])/gm, '');

  // 0. Strip already-persisted Tailwind arbitrary-selector / Svelte JSON attribute debris (e.g. HF Blog)
  text = text.replace(LEAKED_JSON_ATTR_DEBRIS_RE, ' ');
  text = text.replace(TAILWIND_DEBRIS_RE, ' ');

  // 1. Strip HTML comments and non-prose blocks (style, script, svg, picture)
  text = text.replace(/<!--[\s\S]*?-->/g, '');
  text = text.replace(/<style\b(?:[^>"']|"[^"]*"|'[^']*')*>[\s\S]*?<\/style>/gi, '');
  text = text.replace(/<script\b(?:[^>"']|"[^"]*"|'[^']*')*>[\s\S]*?<\/script>/gi, '');
  text = text.replace(/<svg\b(?:[^>"']|"[^"]*"|'[^']*')*>[\s\S]*?<\/svg>/gi, '');
  text = text.replace(/<picture\b(?:[^>"']|"[^"]*"|'[^']*')*>[\s\S]*?<\/picture>/gi, '');

  // Strip standalone <source> / <img> tags (e.g. relative GitHub assets, badges, or truncated <picture>)
  text = text.replace(/<(?:source|img)\b(?:[^>"']|"[^"]*"|'[^']*')*\/?>/gi, '');

  // 2. Convert simple semantic HTML links BEFORE headings so links inside <h1..h6> stay clickable
  text = text.replace(
    /<a\s+(?:[^>"']|"[^"]*"|'[^']*')*?\bhref=["']([^"']+)["'](?:[^>"']|"[^"]*"|'[^']*')*>([\s\S]*?)<\/a>/gi,
    (_m, rawHref: string, inner: string) => {
      const label = removeHtmlTagsQuoteAware(inner, '').replace(/\s+/g, ' ').trim();
      if (!label) return '';
      const href = rawHref.trim();
      if (/^https?:\/\//i.test(href)) {
        return `[${label}](${href})`;
      }
      if (repoCtx && isRelativeTarget(href)) {
        return `[${label}](${rewriteRelativeGitHubUrl(href, 'blob', repoCtx)})`;
      }
      return label;
    }
  );

  text = text.replace(
    /<h([1-6])\b(?:[^>"']|"[^"]*"|'[^']*')*>([\s\S]*?)<\/h\1>/gi,
    (_m, level: string, inner: string) => {
      const clean = removeHtmlTagsQuoteAware(inner, '').replace(/\s+/g, ' ').trim();
      return clean ? `\n\n${'#'.repeat(Number(level))} ${clean}\n\n` : '\n';
    }
  );

  text = text.replace(
    /<(?:strong|b)\b(?:[^>"']|"[^"]*"|'[^']*')*>([\s\S]*?)<\/(?:strong|b)>/gi,
    (_m, inner: string) => {
      const clean = removeHtmlTagsQuoteAware(inner, '').trim();
      return clean ? `**${clean}**` : '';
    }
  );

  text = text.replace(
    /<(?:em|i)\b(?:[^>"']|"[^"]*"|'[^']*')*>([\s\S]*?)<\/(?:em|i)>/gi,
    (_m, inner: string) => {
      const clean = removeHtmlTagsQuoteAware(inner, '').trim();
      return clean ? `*${clean}*` : '';
    }
  );

  text = text.replace(
    /<code\b(?:[^>"']|"[^"]*"|'[^']*')*>([\s\S]*?)<\/code>/gi,
    (_m, inner: string) => {
      const clean = removeHtmlTagsQuoteAware(inner, '').trim();
      return clean ? `\`${clean}\`` : '';
    }
  );

  text = text.replace(/<br\s*\/?>/gi, '\n');
  text = text.replace(/<hr\s*\/?>/gi, '\n\n---\n\n');
  text = text.replace(
    /<\/(?:p|div|li|tr|summary|blockquote|section|header|footer|figure|figcaption|details|h[1-6])>/gi,
    '\n'
  );

  // 3. Strip remaining quote-aware HTML tags, decode entities, and clean stray leading attribute fragments
  text = removeHtmlTagsQuoteAware(text, '');
  text = text.replace(HTML_TAG_RE, '');
  text = decodeBasicHtmlEntities(text);
  // Second pass for entity-decoded Tailwind/HTML attribute debris (e.g. "&quot;>" -> "\">")
  text = text.replace(TAILWIND_DEBRIS_RE, ' ');
  // Remove stray broken HTML attribute quote+bracket fragments at line starts (e.g. '"> ')
  text = text.replace(/(?:^|\n)[ \t]*["']\s*>[ \t]*/g, '\n');

  // 4. Strip pure shields/badge-image walls (both linked [![...](badge)](...) and standalone ![...](badge))
  text = text.replace(/\[!\[[^\]]*\]\(([^)]+)\)\]\([^)]*\)/g, (match, imgTarget: string) => {
    const { path } = splitMarkdownLinkTarget(imgTarget);
    return BADGE_IMAGE_URL_RE.test(path) ? '' : match;
  });
  text = text.replace(/!\[[^\]]*\]\(([^)]+)\)/g, (match, imgTarget: string) => {
    const { path } = splitMarkdownLinkTarget(imgTarget);
    return BADGE_IMAGE_URL_RE.test(path) ? '' : match;
  });

  // Clean up lines left with only punctuation/separators after stripping badge walls
  text = text.replace(/^[ \t]*(?:[|•·\-–—]+[ \t]*)+$/gm, '');
  text = text.replace(/[ \t]+\n/g, '\n');
  text = text.replace(/\n[ \t]+\n/g, '\n\n');
  text = text.replace(/\n{3,}/g, '\n\n');
  return text;
}

function rewriteRelativeMarkdownLinksOutsideInlineCode(
  segment: string,
  repoCtx: { repoFullName: string; defaultBranch: string }
): string {
  // 1. Relative Markdown images (preserve inline `code` spans untouched)
  let text = segment.replace(
    /(`[^`\n]+`)|!\[([^\]]*)\]\(([^)]+)\)/g,
    (match, inlineCode: string | undefined, alt: string, rawTarget: string) => {
      if (inlineCode) return inlineCode;
      const { path, titleSuffix } = splitMarkdownLinkTarget(rawTarget);
      if (!isRelativeTarget(path)) return match;
      const rewritten = rewriteRelativeGitHubUrl(path, 'raw', repoCtx);
      return `![${alt}](${rewritten}${titleSuffix})`;
    }
  );

  // 2. Relative Markdown links including code-formatted labels like [`AGENTS.md`](AGENTS.md)
  //    while preserving pure inline code spans like `[foo](bar.md)` untouched
  text = text.replace(
    /(`[^`\n]+`)|(^|[^!])\[([^\]]+)\]\(([^)]+)\)/g,
    (
      match,
      inlineCode: string | undefined,
      prefix: string,
      label: string,
      rawTarget: string
    ) => {
      if (inlineCode) return inlineCode;
      const { path, titleSuffix } = splitMarkdownLinkTarget(rawTarget);
      if (!isRelativeTarget(path)) return match;
      const rewritten = rewriteRelativeGitHubUrl(path, 'blob', repoCtx);
      return `${prefix}[${label}](${rewritten}${titleSuffix})`;
    }
  );

  // 3. Reference-style relative link definitions: [id]: ./docs/guide.md
  text = text.replace(
    /^([ \t]*\[[^\]]+\]:[ \t]*)(\S+)(.*)$/gm,
    (match, defPrefix: string, rawUrl: string, rest: string) => {
      const unwrapped = rawUrl.startsWith('<') && rawUrl.endsWith('>') ? rawUrl.slice(1, -1) : rawUrl;
      if (!isRelativeTarget(unwrapped)) return match;
      return `${defPrefix}${rewriteRelativeGitHubUrl(unwrapped, 'blob', repoCtx)}${rest}`;
    }
  );

  return text;
}

/**
 * Sanitizes raw GitHub README / RSS HTML tags (e.g. <div align="center">, <picture>, <source>,
 * <img>, <sub>), strips badge walls and Tailwind attribute debris, and rewrites relative GitHub
 * Markdown links/images to canonical GitHub blob/raw URLs while preserving fenced & inline code.
 * XSS-safe: output is rendered by ReactMarkdown without raw HTML passthrough.
 */
export function cleanMarkdownExcerpt(
  raw?: string | null,
  context?: MarkdownExcerptContext
): string {
  if (!raw) return '';
  const repoCtx = resolveGitHubRepoContext(context);
  const fencedParts = raw.split(FENCED_CODE_BLOCK_RE);
  const cleaned = fencedParts
    .map((segment, idx) => {
      // Odd indices are captured fenced code blocks — preserve verbatim
      if (idx % 2 === 1) return segment;
      // Preserve inline backtick code spans while stripping HTML / badge walls
      const inlineParts = segment.split(INLINE_CODE_SPAN_RE);
      const htmlCleaned = inlineParts
        .map((part, inlineIdx) =>
          inlineIdx % 2 === 1 ? part : cleanHtmlChunkOutsideCode(part, repoCtx)
        )
        .join('');
      return repoCtx
        ? rewriteRelativeMarkdownLinksOutsideInlineCode(htmlCleaned, repoCtx)
        : htmlCleaned;
    })
    .join('');

  return cleaned.replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Strips raw Markdown & light HTML formatting into clean, readable plain text
 * suitable for card summaries and compact triage previews.
 */
export function cleanMarkdownToPlainText(raw?: string | null): string {
  if (!raw) return '';
  let text = raw;

  // Remove fenced code block delimiters while keeping short inline context readable
  text = text.replace(/```[^\n]*\n([\s\S]*?)```/g, ' $1 ');
  // Convert markdown images ![alt](url) -> alt
  text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1');
  // Convert markdown links [label](url) -> label
  text = text.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
  // Strip reference-style link definitions [id]: https://...
  text = text.replace(/^\s*\[[^\]]+\]:\s*\S+.*$/gm, '');
  // Strip HTML tags (common in RSS summaries)
  text = text.replace(/<[^>]+>/g, ' ');
  text = decodeBasicHtmlEntities(text);
  // Strip headings, blockquotes, horizontal rules, list markers
  text = text.replace(/^\s{0,3}#{1,6}\s+/gm, '');
  text = text.replace(/^\s*>\s?/gm, '');
  text = text.replace(/^\s*([-*_])\1{2,}\s*$/gm, ' ');
  text = text.replace(/^\s*[-*+]\s+/gm, '');
  text = text.replace(/^\s*\d+\.\s+/gm, '');
  // Strip inline emphasis, strikethrough, and code backticks
  text = text.replace(/`([^`]+)`/g, '$1');
  text = text.replace(/(\*\*|__|~~)(.*?)\1/g, '$2');
  text = text.replace(/(^|[\s(])([*_])([^*_\n]+)\2(?=[\s).,!?:;]|$)/g, '$1$3');
  // Remove stray markdown symbols left over from partial fragments
  text = text.replace(/[*_`#]{2,}/g, '');
  // Collapse whitespace
  text = text.replace(/\s+/g, ' ').trim();

  return text;
}

function trimWithEllipsis(text: string, maxLen: number): string {
  if (!text || text.length <= maxLen) return text;
  const sliced = text.slice(0, maxLen).trimEnd();
  return `${sliced.replace(/[，,、;；:\s-]+$/, '')}…`;
}

function normalizeForComparison(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '')
    .trim();
}

function cleanUniqueList(entries?: string[] | null, maxCount = 3): string[] {
  if (!Array.isArray(entries) || entries.length === 0) return [];
  const result: string[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    const cleaned = cleanMarkdownToPlainText(entry);
    if (!cleaned) continue;
    const norm = normalizeForComparison(cleaned);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    result.push(cleaned);
    if (result.length >= maxCount) break;
  }
  return result;
}

export function hasCjkText(text?: string | null): boolean {
  if (!text) return false;
  return /[\u4e00-\u9fff\u3400-\u4dbf]/.test(text);
}

/**
 * Returns true when text contains Latin letters and has < 10% CJK characters.
 * Used to collapse raw English excerpts by default for zh-CN readers.
 */
export function isPredominantlyLatin(text?: string | null): boolean {
  if (!text) return false;
  const cleaned = cleanMarkdownToPlainText(text).replace(/https?:\/\/\S+/g, ' ');
  const cjkCount = (cleaned.match(CJK_CHAR_RE) ?? []).length;
  const latinCount = (cleaned.match(LATIN_LETTER_RE) ?? []).length;
  const total = cjkCount + latinCount;
  if (total === 0 || latinCount < 16) return false;
  return cjkCount / total < 0.1;
}

/**
 * Zero-cost full-page translation URL via Google Translate.
 */
export function buildTranslateUrl(canonicalUrl: string, lang: Locale): string {
  const tl = lang === 'zh-CN' ? 'zh-CN' : 'en';
  return `https://translate.google.com/translate?sl=auto&tl=${tl}&u=${encodeURIComponent(canonicalUrl)}`;
}

/**
 * Clean hostname display for subtle card footers.
 */
export function extractDisplayDomain(canonicalUrl?: string | null): string {
  if (!canonicalUrl) return '';
  try {
    return new URL(canonicalUrl).hostname.replace(/^www\./i, '');
  } catch {
    return '';
  }
}

/**
 * Localized title selector:
 * - zh-CN: titleZh -> fallback original title
 * - en: titleEn -> fallback original title
 */
export function getLocalizedTitle(item: ItemCard, lang: Locale): string {
  const localized =
    lang === 'zh-CN'
      ? (item.titleZh || item.analysis?.titleZh || '').trim()
      : (item.titleEn || item.analysis?.titleEn || '').trim();
  return localized || item.title;
}

/**
 * Returns original title as a subtle secondary subtitle ONLY when it meaningfully
 * differs from the displayed localized title.
 */
export function getSecondaryTitle(item: ItemCard, lang: Locale): string | null {
  const original = (item.title || '').trim();
  if (!original) return null;
  const primary = getLocalizedTitle(item, lang).trim();
  if (!primary) return null;
  if (normalizeForComparison(primary) === normalizeForComparison(original)) {
    return null;
  }
  return original;
}

/**
 * Primary compelling summary text (legacy fallback helper).
 * Prefers `item.analysis?.oneLiner`; falls back to cleaned `item.rawSummary`
 * when blank or too short to be informative.
 */
export function getCardSummary(item: ItemCard, maxLen = 220): string {
  const oneLiner = cleanMarkdownToPlainText(item.analysis?.oneLiner);
  if (oneLiner.length >= MIN_ONELINER_LENGTH) {
    return trimWithEllipsis(oneLiner, maxLen);
  }
  const raw = cleanMarkdownToPlainText(item.rawSummary);
  if (raw.length > oneLiner.length) {
    return trimWithEllipsis(raw, maxLen);
  }
  return trimWithEllipsis(oneLiner || raw, maxLen);
}

/**
 * Localized summary selector:
 * - zh-CN: summaryZh -> fallback cleaned oneLiner / rawSummary
 * - en: summaryEn -> fallback cleaned oneLiner / rawSummary
 */
export function getLocalizedSummary(item: ItemCard, lang: Locale, maxLen = 220): string {
  const candidate =
    lang === 'zh-CN'
      ? cleanMarkdownToPlainText(item.summaryZh || item.analysis?.summaryZh)
      : cleanMarkdownToPlainText(item.summaryEn || item.analysis?.summaryEn);

  if (candidate.length >= MIN_LOCALIZED_SUMMARY_LENGTH) {
    return trimWithEllipsis(candidate, maxLen);
  }
  return getCardSummary(item, maxLen);
}

/**
 * Explicit language summary getter for Bilingual (`双语`) mode.
 * Returns null if the requested side has no dedicated content (prevents duplicating text).
 */
export function getExplicitSummaryForLang(
  item: ItemCard,
  target: 'zh' | 'en',
  maxLen = 400
): string | null {
  if (target === 'zh') {
    const zh = cleanMarkdownToPlainText(item.summaryZh || item.analysis?.summaryZh);
    if (zh.length >= MIN_LOCALIZED_SUMMARY_LENGTH) return trimWithEllipsis(zh, maxLen);
    const oneLiner = cleanMarkdownToPlainText(item.analysis?.oneLiner);
    if (oneLiner.length >= MIN_LOCALIZED_SUMMARY_LENGTH && hasCjkText(oneLiner)) {
      return trimWithEllipsis(oneLiner, maxLen);
    }
    return null;
  }

  const en = cleanMarkdownToPlainText(item.summaryEn || item.analysis?.summaryEn);
  if (en.length >= MIN_LOCALIZED_SUMMARY_LENGTH) return trimWithEllipsis(en, maxLen);
  const oneLiner = cleanMarkdownToPlainText(item.analysis?.oneLiner);
  if (oneLiner.length >= MIN_LOCALIZED_SUMMARY_LENGTH && !hasCjkText(oneLiner)) {
    return trimWithEllipsis(oneLiner, maxLen);
  }
  return null;
}

/**
 * Clean, deduplicated highlights (legacy fallback helper).
 */
export function getCardHighlights(item: ItemCard, maxCount = 2): string[] {
  return cleanUniqueList(item.analysis?.highlights, maxCount);
}

/**
 * Localized highlights selector:
 * - zh-CN: highlightsZh -> fallback highlights
 * - en: highlightsEn -> fallback highlights
 */
export function getLocalizedHighlights(
  item: ItemCard,
  lang: Locale,
  maxCount = 3
): string[] {
  const raw =
    lang === 'zh-CN'
      ? (item.highlightsZh?.length ? item.highlightsZh : item.analysis?.highlightsZh)
      : (item.highlightsEn?.length ? item.highlightsEn : item.analysis?.highlightsEn);
  const localized = cleanUniqueList(raw, maxCount);
  if (localized.length > 0) return localized;
  return cleanUniqueList(item.analysis?.highlights, maxCount);
}

/**
 * Explicit language highlights getter for Bilingual (`双语`) mode.
 */
export function getExplicitHighlightsForLang(
  item: ItemCard,
  target: 'zh' | 'en',
  maxCount = 3
): string[] {
  if (target === 'zh') {
    const zh = cleanUniqueList(
      item.highlightsZh?.length ? item.highlightsZh : item.analysis?.highlightsZh,
      maxCount
    );
    if (zh.length > 0) return zh;
    const legacy = cleanUniqueList(item.analysis?.highlights, maxCount);
    return legacy.some((h) => hasCjkText(h)) ? legacy : [];
  }

  const en = cleanUniqueList(
    item.highlightsEn?.length ? item.highlightsEn : item.analysis?.highlightsEn,
    maxCount
  );
  if (en.length > 0) return en;
  const legacy = cleanUniqueList(item.analysis?.highlights, maxCount);
  return legacy.length > 0 && !legacy.some((h) => hasCjkText(h)) ? legacy : [];
}

/**
 * Returns the first highlight that adds distinct context beyond the primary summary.
 */
export function getDistinctTopHighlight(
  item: ItemCard,
  summary: string,
  lang: Locale = 'zh-CN'
): string | null {
  const candidates = getLocalizedHighlights(item, lang, 3);
  if (candidates.length === 0) return null;

  const normSummary = normalizeForComparison(summary);
  for (const candidate of candidates) {
    const normCandidate = normalizeForComparison(candidate);
    if (!normCandidate) continue;
    if (!normSummary) return candidate;
    if (normSummary.includes(normCandidate) || normCandidate.includes(normSummary)) {
      continue;
    }
    return candidate;
  }
  return null;
}

/**
 * Clean fit-scenario one-liner.
 */
export function getCardFitScenario(item: ItemCard, maxLen = 140): string {
  const cleaned = cleanMarkdownToPlainText(item.analysis?.fitScenarios);
  return trimWithEllipsis(cleaned, maxLen);
}

export type SourceBadgeKind =
  | 'mcp'
  | 'cli'
  | 'research'
  | 'github'
  | 'hn'
  | 'anthropic'
  | 'openai'
  | 'google'
  | 'deepseek'
  | 'qwen'
  | 'lobsters'
  | 'blog';

export interface SourceBadgeMeta {
  kind: SourceBadgeKind;
  monogram: string;
  className: string;
  label: string;
}

const LAB_MONOCHROME_CLASS =
  'bg-zinc-900 text-zinc-50 ring-1 ring-zinc-900/15 dark:bg-zinc-100 dark:text-zinc-900 dark:ring-white/20';

export interface SourceBadgeInput {
  sourceName?: string | null;
  canonicalUrl?: string | null;
  title?: string | null;
  provenance?: string | null;
  author?: string | null;
  analysis?: { tags?: string[] } | null;
  metadata?: Record<string, unknown> | null;
}

/**
 * Returns crisp circular visual badge metadata for immediate sub-source recognition.
 */
export function getSourceBadgeMeta(item: SourceBadgeInput): SourceBadgeMeta {
  const source = (item.sourceName || '').toLowerCase();
  const url = (item.canonicalUrl || '').toLowerCase();
  const title = (item.title || '').toLowerCase();
  const author = (item.author || '').toLowerCase();
  const tags = (item.analysis?.tags ?? []).map((t) => t.toLowerCase());
  const meta = item.metadata ?? {};

  // 1. Official AI Labs — clean monochrome brand monograms
  if (
    url.includes('anthropic.com') ||
    url.includes('github.com/anthropics/') ||
    source.includes('anthropic')
  ) {
    return {
      kind: 'anthropic',
      monogram: 'A',
      className: LAB_MONOCHROME_CLASS,
      label: 'Anthropic',
    };
  }

  if (
    url.includes('openai.com') ||
    url.includes('github.com/openai/') ||
    source.includes('openai')
  ) {
    return {
      kind: 'openai',
      monogram: 'O',
      className: LAB_MONOCHROME_CLASS,
      label: 'OpenAI',
    };
  }

  if (
    url.includes('deepmind.google') ||
    url.includes('blog.google') ||
    url.includes('research.google') ||
    url.includes('developers.googleblog') ||
    url.includes('github.com/google') ||
    source.includes('google') ||
    source.includes('deepmind') ||
    source.includes('gemini')
  ) {
    return {
      kind: 'google',
      monogram: 'G',
      className: LAB_MONOCHROME_CLASS,
      label: 'Google DeepMind',
    };
  }

  if (
    url.includes('deepseek.com') ||
    url.includes('github.com/deepseek-ai/') ||
    source.includes('deepseek')
  ) {
    return {
      kind: 'deepseek',
      monogram: 'D',
      className: LAB_MONOCHROME_CLASS,
      label: 'DeepSeek',
    };
  }

  if (
    url.includes('qwenlm.github.io') ||
    url.includes('github.com/qwenlm/') ||
    source.includes('qwen')
  ) {
    return {
      kind: 'qwen',
      monogram: 'Q',
      className: LAB_MONOCHROME_CLASS,
      label: 'Qwen',
    };
  }

  // 2. Papers / Hugging Face / Research — crisp violet circular badge with BookOpen icon
  if (
    url.includes('huggingface.co') ||
    url.includes('arxiv.org') ||
    source.includes('hugging face') ||
    source.includes('daily papers') ||
    meta.source_type === 'hf_papers' ||
    typeof meta.arxivId === 'string'
  ) {
    return {
      kind: 'research',
      monogram: 'R',
      className:
        'bg-violet-100 text-violet-700 ring-1 ring-violet-200/80 dark:bg-violet-500/20 dark:text-violet-300 dark:ring-violet-400/30',
      label: 'Research & Papers',
    };
  }

  // 3. Show HN / Hacker News — crisp orange Y badge
  if (
    url.includes('news.ycombinator.com') ||
    source.includes('show hn') ||
    source.startsWith('hn ')
  ) {
    return {
      kind: 'hn',
      monogram: 'Y',
      className:
        'bg-orange-500/15 text-orange-700 ring-1 ring-orange-500/25 dark:bg-orange-500/25 dark:text-orange-300 dark:ring-orange-400/30',
      label: 'Hacker News',
    };
  }

  // 4. Lobsters — crisp rose/red L badge
  if (url.includes('lobste.rs') || source.includes('lobsters')) {
    return {
      kind: 'lobsters',
      monogram: 'L',
      className:
        'bg-rose-100 text-rose-700 ring-1 ring-rose-200/80 dark:bg-rose-500/20 dark:text-rose-300 dark:ring-rose-400/30',
      label: 'Lobsters',
    };
  }

  // 5. MCP Ecosystem sources — crisp indigo circular badge with Plug icon
  if (
    source.includes('mcp') ||
    /\b(mcp|mcp-server|modelcontextprotocol)\b/i.test(title) ||
    tags.some((t) => t === 'mcp' || t === 'mcp-server' || t === 'modelcontextprotocol')
  ) {
    return {
      kind: 'mcp',
      monogram: 'M',
      className:
        'bg-indigo-100 text-indigo-700 ring-1 ring-indigo-200/80 dark:bg-indigo-500/20 dark:text-indigo-300 dark:ring-indigo-400/30',
      label: 'MCP Ecosystem',
    };
  }

  // 6. CLI / Worktree / Claude Code / TUI sources — crisp amber circular badge with Terminal icon
  if (
    source.includes('claude code') ||
    source.includes('codex') ||
    source.includes('worktree') ||
    source.includes('tui') ||
    source.includes('terminal') ||
    /\b(cli|tui|terminal|worktree|claude code|codex|opencode|aider)\b/i.test(title) ||
    tags.some((t) =>
      /^(cli|tui|terminal|worktree|git-worktree|git-worktrees|claude-code|codex|codex-cli|opencode|aider)$/.test(
        t
      )
    )
  ) {
    return {
      kind: 'cli',
      monogram: '>',
      className:
        'bg-amber-100 text-amber-800 ring-1 ring-amber-200/80 dark:bg-amber-500/20 dark:text-amber-300 dark:ring-amber-400/30',
      label: 'CLI & Workspace',
    };
  }

  // 7. General GitHub / OSS — crisp dark-zinc GitHub icon
  if (
    url.includes('github.com') ||
    source.startsWith('github') ||
    source.startsWith('releases:') ||
    item.provenance === 'github_radar'
  ) {
    return {
      kind: 'github',
      monogram: 'GH',
      className:
        'bg-zinc-800 text-zinc-50 ring-1 ring-zinc-900/10 dark:bg-zinc-200 dark:text-zinc-900 dark:ring-white/15',
      label: 'GitHub',
    };
  }

  // 8. Independent blogs & web sources
  const labelSeed = (item.sourceName || author || extractDisplayDomain(item.canonicalUrl) || 'S').trim();
  const initial = (labelSeed.match(/[A-Za-z0-9\u4e00-\u9fff]/)?.[0] || 'S').toUpperCase();
  return {
    kind: 'blog',
    monogram: initial,
    className:
      'bg-zinc-100 text-zinc-700 ring-1 ring-zinc-200/80 dark:bg-zinc-800 dark:text-zinc-200 dark:ring-zinc-700/70',
    label: item.sourceName || 'Blog',
  };
}

export type SemanticCategoryKey =
  | 'model_launch'
  | 'mcp_ecosystem'
  | 'cli_workspace'
  | 'research_eval'
  | 'agent_framework'
  | 'engineering';

export interface SemanticCategory {
  key: SemanticCategoryKey;
  label: string;
  className: string;
}

const SEMANTIC_CATEGORY_META: Record<
  SemanticCategoryKey,
  { labels: Record<Locale, string>; className: string }
> = {
  model_launch: {
    labels: { 'zh-CN': '模型发布', en: 'Model Launch' },
    className:
      'border bg-sky-50 text-sky-700 border-sky-200/60 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/20',
  },
  mcp_ecosystem: {
    labels: { 'zh-CN': 'MCP 生态', en: 'MCP' },
    className:
      'border bg-indigo-50 text-indigo-700 border-indigo-200/60 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-500/20',
  },
  cli_workspace: {
    labels: { 'zh-CN': 'CLI 与终端', en: 'CLI & TUI' },
    className:
      'border bg-amber-50 text-amber-700 border-amber-200/60 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/20',
  },
  research_eval: {
    labels: { 'zh-CN': '论文与评测', en: 'Research' },
    className:
      'border bg-violet-50 text-violet-700 border-violet-200/60 dark:bg-violet-500/15 dark:text-violet-300 dark:border-violet-500/20',
  },
  agent_framework: {
    labels: { 'zh-CN': '智能体框架', en: 'Agent' },
    className:
      'border bg-emerald-50 text-emerald-700 border-emerald-200/60 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/20',
  },
  engineering: {
    labels: { 'zh-CN': '工程与开源', en: 'Engineering' },
    className:
      'border bg-zinc-100 text-zinc-700 border-zinc-200/70 dark:bg-zinc-800 dark:text-zinc-300 dark:border-zinc-700/60',
  },
};

/**
 * Returns EXACTLY ONE soft pastel semantic category pill per card,
 * evaluated in strict specificity order across 6 distinct categories.
 */
export function getSemanticCategory(item: ItemCard, lang: Locale): SemanticCategory {
  const source = (item.sourceName || '').toLowerCase();
  const url = (item.canonicalUrl || '').toLowerCase();
  const title = (item.title || '').toLowerCase();
  const contentType = (item.contentType || '').toLowerCase();
  const tags = (item.analysis?.tags ?? []).map((tag) => tag.toLowerCase());
  const meta = item.metadata ?? {};

  const isRelease =
    /^releases:/i.test(item.sourceName || '') ||
    GITHUB_RELEASE_URL_RE.test(item.canonicalUrl || '') ||
    meta.source_type === 'github_release' ||
    typeof meta.tag_name === 'string' ||
    typeof meta.release_tag === 'string';

  // 1. Model Launch — frontier model releases & official AI lab announcements
  const isOfficialLab =
    item.provenance === 'official' &&
    /(openai|anthropic|deepmind|gemini|deepseek|qwen|google\s*(ai|research))/i.test(
      `${source} ${url}`
    );
  const isModelLaunch =
    !isRelease &&
    (isOfficialLab ||
      (/\b(openai|anthropic|deepmind|gemini|deepseek|qwen|gpt-?\d|claude\s*4|model\s+launch)\b/i.test(
        title
      ) &&
        /\b(model|launch|introducing|announcing|releasing|open-weights|weights|checkpoint|diffusion|reasoning|frontier|api)\b/i.test(
          `${title} ${tags.join(' ')}`
        )));

  // 2. MCP Ecosystem
  const isMcp =
    source.includes('mcp') ||
    /\b(mcp|mcp-server|modelcontextprotocol)\b/i.test(title) ||
    tags.some((t) =>
      /^(mcp|mcp-server|modelcontextprotocol|model-context-protocol)$/.test(t) ||
      t.endsWith('-mcp') ||
      t.startsWith('mcp-')
    );

  // 3. CLI & Workspace (CLI, TUI, terminal, worktree, workspace, Claude Code, Codex, desktop, releases)
  const isCliWorkspace =
    isRelease ||
    /(claude\s*code|codex|worktree|workspaces|tuis?\b|terminal)/i.test(source) ||
    /\b(cli|tui|terminal|worktree|worktrees|workspace|claude\s*code|codex|opencode|aider|desktop)\b/i.test(
      title
    ) ||
    tags.some((t) =>
      /^(cli|tui|terminal|worktree|worktrees|git-worktree|git-worktrees|workspace|claude-code|codex|codex-cli|opencode|aider|desktop|release)$/.test(
        t
      )
    );

  // 4. Research & Eval
  const isResearchEval =
    url.includes('huggingface.co/papers') ||
    url.includes('arxiv.org') ||
    source.includes('daily papers') ||
    meta.source_type === 'hf_papers' ||
    typeof meta.arxivId === 'string' ||
    /\b(paper|arxiv|benchmark|eval|evals|lean\s*4?|formal[- ]verification|theorem|research)\b/i.test(
      title
    ) ||
    tags.some((t) =>
      /^(paper|papers|arxiv|hf_papers|benchmark|benchmarks|eval|evals|lean|formal-verification|theorem|research)$/.test(
        t
      )
    );

  // 5. Agent Framework & Skills
  const isAgentFramework =
    contentType === 'agent' ||
    contentType === 'skill' ||
    contentType === 'harness' ||
    /\b(agent|agents|harness|skill|skills|multi-agent|orchestrat\w*|subagent|memory|mem)\b/i.test(
      title
    ) ||
    tags.some((t) =>
      /(agent|harness|skill|multi-agent|orchestrat|subagent|memory|\bmem\b)/.test(t)
    );

  let key: SemanticCategoryKey = 'engineering';
  if (isModelLaunch) {
    key = 'model_launch';
  } else if (isMcp) {
    key = 'mcp_ecosystem';
  } else if (isCliWorkspace) {
    key = 'cli_workspace';
  } else if (isResearchEval) {
    key = 'research_eval';
  } else if (isAgentFramework) {
    key = 'agent_framework';
  }

  const metaEntry = SEMANTIC_CATEGORY_META[key];
  return {
    key,
    label: metaEntry.labels[lang],
    className: metaEntry.className,
  };
}

/**
 * Resolves a stable repository grouping key for GitHub Release streams so
 * multiple versions of the same repository can be folded cleanly.
 */
export function getReleaseRepoKey(item: ItemCard): string | null {
  const meta = item.metadata ?? {};
  const repoFullName =
    typeof meta.repo_full_name === 'string' ? meta.repo_full_name.trim().toLowerCase() : '';
  const sourceName = (item.sourceName || '').trim();
  const isReleaseSourceName = /^releases:/i.test(sourceName);
  const urlMatch = (item.canonicalUrl || '').match(GITHUB_RELEASE_URL_RE);
  const isGithubReleaseMeta =
    meta.source_type === 'github_release' ||
    typeof meta.tag_name === 'string' ||
    typeof meta.release_tag === 'string';

  if (repoFullName && (isReleaseSourceName || Boolean(urlMatch) || isGithubReleaseMeta)) {
    return `repo:${repoFullName}`;
  }
  if (urlMatch?.[1]) {
    return `repo:${urlMatch[1].toLowerCase()}`;
  }
  if (isReleaseSourceName || isGithubReleaseMeta) {
    if (item.sourceId !== null) {
      return `source:${item.sourceId}`;
    }
    if (sourceName) {
      return `name:${sourceName.toLowerCase()}`;
    }
  }
  return null;
}

export interface DisplaySignal {
  primary: ItemCard;
  olderReleases: ItemCard[];
  repoKey: string | null;
}

/**
 * Groups consecutive or scattered releases from the same GitHub repository,
 * keeping the highest-ranked (first in current sort order) release as primary
 * and attaching the rest under `olderReleases`.
 */
export function groupSignalItems(items: ItemCard[], groupReleases: boolean): DisplaySignal[] {
  if (!groupReleases) {
    return items.map((item) => ({ primary: item, olderReleases: [], repoKey: null }));
  }

  const groups: DisplaySignal[] = [];
  const byRepoKey = new Map<string, DisplaySignal>();

  for (const item of items) {
    const repoKey = getReleaseRepoKey(item);
    if (!repoKey) {
      groups.push({ primary: item, olderReleases: [], repoKey: null });
      continue;
    }

    const existing = byRepoKey.get(repoKey);
    if (existing) {
      existing.olderReleases.push(item);
    } else {
      const group: DisplaySignal = {
        primary: item,
        olderReleases: [],
        repoKey,
      };
      byRepoKey.set(repoKey, group);
      groups.push(group);
    }
  }

  return groups;
}
