import type { WorkerEnv } from '../types';
import type { SecurityReport } from './securityScanner';

export interface VerifiableItem {
  id?: number;
  canonicalUrl: string;
  contentType: string;
  provenance: string;
  title: string;
  author: string;
  rawSummary: string;
  rawContent: string;
  metadata: Record<string, unknown>;
}

export interface VerificationResult {
  oneLiner: string;
  titleZh: string | null;
  titleEn: string | null;
  summaryZh: string | null;
  summaryEn: string | null;
  highlightsZh: string[];
  highlightsEn: string[];
  verdict: 'must_read' | 'skim' | 'skip';
  score: number;
  highlights: string[];
  fitScenarios: string;
  tags: string[];
  securityReport: SecurityReport;
  securitySummary: string;
  modelName: string;
  analyzedAt: string;
}

export interface ScoreSubscores {
  technicalDepth: number;
  practicalUtility: number;
  audienceBreadth: number;
  sourceAuthority: number;
}

export interface CalibratedScoreResult {
  score: number;
  verdict: 'must_read' | 'skim' | 'skip';
  tractionBonus: number;
  usedSubscores: boolean;
}

const DEFAULT_LLM_BASE_URL = 'https://api.openai.com/v1';
const DEFAULT_LLM_MODEL = 'gpt-4o-mini';
const FRONTIER_MODEL_LAUNCH_MIN_SCORE = 86;
const BENCHMARK_REVIEW_MIN_SCORE = 80;
const NICHE_DOMAIN_SCORE_THRESHOLD = 72;
const NICHE_DOMAIN_SCORE_CAP = 70;
const SKIP_MAX_SCORE = 54;
const MAX_BILINGUAL_HIGHLIGHTS = 3;
export const MAX_LLM_RAW_CONTENT_CHARS = 3000;
export const LLM_RAW_CONTENT_HEAD_CHARS = 2400;
export const LLM_RAW_CONTENT_TAIL_CHARS = 600;
export const MAX_LLM_SKILL_MD_CHARS = 1500;
export const MAX_LLM_RAW_SUMMARY_CHARS = 800;
const MAX_LLM_METADATA_STRING_CHARS = 500;
const PROMPT_TRUNCATION_SEPARATOR = '\n...[truncated]...\n';
const CJK_REGEX = /[\u4e00-\u9fff]/;

const OFFICIAL_LAB_NAME_REGEX =
  /\b(?:openai|anthropic|deepmind|gemini|deepseek|qwen|hugging\s*face)\b/i;
const TECHNICAL_ESSAY_NAME_REGEX =
  /\b(?:simon\s*willison|lil'log|lilian\s*weng|chip\s*huyen|latent\s*space)\b/i;

function containsChineseText(text: string | null | undefined): boolean {
  return Boolean(text && CJK_REGEX.test(text));
}

function cleanHeadline(rawTitle: string | null | undefined): string {
  if (!rawTitle || !rawTitle.trim()) return '';
  return rawTitle.replace(/\s+/g, ' ').trim();
}

function readStringField(
  parsed: Record<string, unknown>,
  ...keys: string[]
): string {
  for (const key of keys) {
    const val = parsed[key];
    if (typeof val === 'string' && val.trim()) {
      return val.trim();
    }
  }
  return '';
}

function readStringArrayField(
  parsed: Record<string, unknown>,
  maxItems: number,
  ...keys: string[]
): string[] {
  for (const key of keys) {
    const val = parsed[key];
    if (Array.isArray(val)) {
      const items = val
        .map((entry) => (typeof entry === 'string' ? entry.trim() : String(entry ?? '').trim()))
        .filter((entry) => entry.length > 0)
        .slice(0, maxItems);
      if (items.length > 0) {
        return items;
      }
    }
  }
  return [];
}

const TECHNICAL_SIGNAL_MARKERS: readonly string[] = [
  'technical report',
  'system card',
  'model card',
  'architecture',
  'benchmark',
  'evals',
  'evaluation',
  'postmortem',
  'harness',
  'agent',
  'skill.md',
  'agent skill',
  'mcp',
  'sandbox',
  'context engineering',
  'inference',
  'kernel',
  'quantization',
  'fine-tuning',
  'reinforcement learning',
  'rlhf',
  'reasoning',
  'world model',
  'open weights',
  'open-weights',
  'arxiv',
  'ablation',
  'latency',
  'throughput',
  'compiler',
  'migrating',
  'tool use',
  'memory',
  'transformer',
  'moe',
  'mixture-of-experts',
  'terminal-bench',
  'swe-bench',
  'artificial analysis',
  'cost per task',
  'cost-per-task',
  'api speed',
  'tokens per second',
  'token cost',
];

const NAMED_BENCHMARK_MARKERS: readonly string[] = [
  'terminal-bench',
  'swe-bench',
  'artificial analysis',
  'livebench',
  'arc-agi',
  'gpqa',
  'humaneval',
  'aider polyglot',
];

const STRONG_EVAL_MARKERS: readonly string[] = [
  'terminal-bench',
  'swe-bench',
  'artificial analysis',
  'cost per task',
  'cost-per-task',
  'api speed',
  'benchmark',
  'evals',
  'tokens per second',
  'tokens/sec',
  'tok/s',
  'livebench',
  'arc-agi',
  'gpqa',
  'humaneval',
];

const SUPPORTING_EVAL_MARKERS: readonly string[] = [
  'tokens',
  'token cost',
  'per million',
  'latency',
  'throughput',
  'evaluation',
  'speed increase',
  'cost comparison',
  'context window',
  'reasoning effort',
];

const FRONTIER_GITHUB_ORG_PREFIXES: readonly string[] = [
  '/openai/',
  '/anthropics/',
  '/google-deepmind/',
  '/deepseek-ai/',
  '/qwenlm/',
  '/meta-llama/',
];

const PROTECTED_CORE_DEV_GITHUB_ORG_PREFIXES: readonly string[] = [
  '/leanprover/',
  '/modelcontextprotocol/',
  '/rust-lang/',
  '/golang/',
  '/python/',
  '/llvm/',
  '/nodejs/',
  '/astral-sh/',
  '/oven-sh/',
  '/denoland/',
];

const NICHE_DOMAIN_STRONG_MARKERS: readonly string[] = [
  'mexican-law',
  'mexican law',
  'eu-law',
  'eu law',
  'computational-law',
  'computational law',
  'federal & state law',
  'federal and state law',
  'federal statutes',
  'state statutes',
  'reglamentos',
  'scjn invalidations',
  'tax-code',
  'tax code',
  'penal code',
  'civil code',
  'criminal code',
  'municipal code',
  'municipal budget',
  'electoral data',
  'electoral roll',
  'legal corpus',
  'law corpus',
  'statutory corpus',
  'constitutional law',
];

const NICHE_DOMAIN_TERM_PATTERNS: readonly RegExp[] = [
  /\blegal-tech\b|\blegaltech\b/i,
  /\bstatutes?\b|\bstatutory\b/i,
  /\blegislation\b|\blegislative\b/i,
  /\bparliament(?:ary)?\b/i,
  /\bmunicipal(?:it(?:y|ies))?\b/i,
  /\belectoral\b/i,
  /\bconstitutional\b/i,
  /\bjurisdiction(?:al|s)?\b/i,
  /\bordinances?\b|\bbylaws?\b/i,
  /\b(?:federal|state|national|local|mexican|spanish|french|german|japanese|chinese|indian|brazilian|uk|us|eu)\s+(?:&\s+state\s+)?laws?\b/i,
];

const CORPORATE_PR_TITLE_REGEX =
  /\bhow\b.*\band\s+(?:openai|anthropic|google|deepmind|meta|deepseek|qwen)\b|\bpartners?\s+with\b|\bpartnerships?\b|\bacquires?\b|\bacquisition\b|\bboard\b|\bpolicy\b(?!\s+(?:gradient|optimization|learning|iteration|network|search|distillation))|\bfunding\b|\bhiring\b|\bcareers?\b|\bautomotive\b|\bretail\b|\benterprise\s+case\s+study\b|\bcustomer\s+story\b|\bcase\s+study\b|\binvesting\s+in\b|\bhonoring\b|\bcelebrating\b|\bsponsor(?:ing|ship)?\b|\bphilanthrop\w*\b|\bnonprofit\b|\bsummit\b|\bfireside\s+chat\b|\bpress\s+release\b|\bwebinar\b|\baward\b|\bnew\s+office\b/i;

const LAUNCH_VERB_REGEX =
  /\b(?:introducing|announcing|releasing|launching|unveiling|meet)\b/i;

const FRONTIER_MODEL_REGEX =
  /\b(?:gpt[0-9a-z.-]*|claude|gemini|deepseek[0-9a-z.-]*|qwen[0-9a-z.-]*|llama[0-9a-z.-]*|codex|o[1-9](?:-[a-z0-9.]+)?)\b/i;

const FLAGSHIP_ARTIFACT_REGEX =
  /\b(?:flagship\s+model|system\s+card|technical\s+report|model\s+card)\b/i;

const PR_FLUFF_MARKERS: readonly string[] = [
  'investing in',
  'honoring',
  'celebrating',
  'partners with',
  'partnership with',
  'announces partnership',
  'strategic partnership',
  'sponsoring',
  'sponsorship',
  'demo day',
  'summit',
  'conference recap',
  'expanding our office',
  'new office',
  'joins our board',
  'board of directors',
  'human rights',
  'philanthropy',
  'nonprofit',
  'climate and nature',
  'fireside chat',
  'press release',
  'customer story',
  'case study',
  'pricing plan',
  'enterprise plan',
  'subscription plan',
  'try your',
  'webinar',
  'award',
  'welcomes our new',
];

function toInt(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number.parseInt(value.trim(), 10);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

function clampInt(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(value)));
}

function readOptionalNumericInt(
  obj: Record<string, unknown> | null | undefined,
  ...keys: string[]
): number | null {
  if (!obj) return null;
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'number' && Number.isFinite(val)) {
      return Math.round(val);
    }
    if (typeof val === 'string' && /^-?\d+(?:\.\d+)?$/.test(val.trim())) {
      const parsed = Number(val.trim());
      if (Number.isFinite(parsed)) {
        return Math.round(parsed);
      }
    }
  }
  return null;
}

export function extractSubscores(parsed: Record<string, unknown>): ScoreSubscores | null {
  const nested =
    parsed.subscores && typeof parsed.subscores === 'object' && !Array.isArray(parsed.subscores)
      ? (parsed.subscores as Record<string, unknown>)
      : null;

  const td =
    readOptionalNumericInt(nested, 'technical_depth', 'technicalDepth') ??
    readOptionalNumericInt(parsed, 'technical_depth', 'technicalDepth');
  const pu =
    readOptionalNumericInt(nested, 'practical_utility', 'practicalUtility') ??
    readOptionalNumericInt(parsed, 'practical_utility', 'practicalUtility');
  const ab =
    readOptionalNumericInt(nested, 'audience_breadth', 'audienceBreadth') ??
    readOptionalNumericInt(parsed, 'audience_breadth', 'audienceBreadth');
  const sa =
    readOptionalNumericInt(nested, 'source_authority', 'sourceAuthority') ??
    readOptionalNumericInt(parsed, 'source_authority', 'sourceAuthority');

  if (td === null || pu === null || ab === null || sa === null) {
    return null;
  }
  return {
    technicalDepth: clampInt(td, 1, 10),
    practicalUtility: clampInt(pu, 1, 10),
    audienceBreadth: clampInt(ab, 1, 10),
    sourceAuthority: clampInt(sa, 1, 10),
  };
}

function extractTractionMetrics(metadata: Record<string, unknown> | null | undefined): {
  stars: number;
  points: number;
} {
  const meta = metadata ?? {};
  const stars = Math.max(0, toInt(meta.stars), toInt(meta.stargazers_count));
  const points = Math.max(0, toInt(meta.points), toInt(meta.hn_points), toInt(meta.upvotes));
  return { stars, points };
}

export function computeTractionBonus(item: VerifiableItem): number {
  const meta = item.metadata ?? {};
  const { stars, points } = extractTractionMetrics(meta);

  if (stars > 0 || points > 0) {
    const starScore = stars > 0 ? Math.min(10, Math.round(Math.log10(stars + 1) * 2.0)) : 0;
    const pointScore =
      points > 0 ? Math.min(10, Math.round(Math.log10(points * 5 + 1) * 2.5)) : 0;
    return Math.max(starScore, pointScore);
  }

  const prov = (item.provenance ?? '').trim().toLowerCase();
  const sourceType =
    typeof meta.source_type === 'string' ? meta.source_type.trim().toLowerCase() : '';
  const urlLower = (item.canonicalUrl ?? '').trim().toLowerCase();
  const sourceName = typeof meta.source_name === 'string' ? meta.source_name.trim() : '';
  const organization = typeof meta.organization === 'string' ? meta.organization.trim() : '';
  const sourceText = `${item.author ?? ''} ${sourceName} ${organization}`;

  const isPaper =
    prov === 'hf_papers' ||
    sourceType === 'hf_papers' ||
    'arxivId' in meta ||
    'arxiv_id' in meta ||
    urlLower.includes('huggingface.co/papers') ||
    urlLower.includes('arxiv.org/');

  const isOfficialLab =
    !isPaper &&
    (prov === 'lab_blog' ||
      prov === 'official' ||
      isFrontierLabUrl(item.canonicalUrl) ||
      urlLower.includes('huggingface.co/blog') ||
      OFFICIAL_LAB_NAME_REGEX.test(sourceText));

  if (isOfficialLab) {
    return 7;
  }

  const isTechnicalEssay =
    isPaper ||
    prov === 'rss_blog' ||
    prov === 'engineering_blog' ||
    sourceType === 'rss' ||
    urlLower.includes('simonwillison.net') ||
    urlLower.includes('lilianweng.github.io') ||
    urlLower.includes('huyenchip.com') ||
    urlLower.includes('latent.space') ||
    TECHNICAL_ESSAY_NAME_REGEX.test(sourceText);

  if (isTechnicalEssay) {
    return 5;
  }

  return 3;
}

export function computeCalibratedScore(
  item: VerifiableItem,
  subscores: ScoreSubscores | null,
  legacyScore: number | null,
  rawVerdict: 'must_read' | 'skim' | 'skip'
): CalibratedScoreResult {
  const tractionBonus = computeTractionBonus(item);
  let score: number;
  let usedSubscores = false;

  if (subscores !== null) {
    usedSubscores = true;
    const td = clampInt(subscores.technicalDepth, 1, 10);
    const pu = clampInt(subscores.practicalUtility, 1, 10);
    const ab = clampInt(subscores.audienceBreadth, 1, 10);
    const sa = clampInt(subscores.sourceAuthority, 1, 10);
    const aiBase = td * 3.0 + pu * 2.5 + ab * 2.5 + sa * 1.0;
    score = clampInt(Math.round(aiBase + tractionBonus), 5, 96);
    if (rawVerdict === 'skip') {
      score = Math.min(score, SKIP_MAX_SCORE);
    }
  } else {
    const baseLegacy = clampInt(legacyScore ?? 65, 0, 100);
    if (rawVerdict === 'skip') {
      score = Math.min(baseLegacy, SKIP_MAX_SCORE);
    } else {
      const { stars, points } = extractTractionMetrics(item.metadata);
      if (stars > 0 || points > 0) {
        const delta = clampInt(tractionBonus - 6, -3, 4);
        score = clampInt(baseLegacy + delta, 5, 96);
      } else {
        score = clampInt(baseLegacy, 5, 96);
      }
    }
  }

  let verdict: 'must_read' | 'skim' | 'skip';
  if (rawVerdict === 'skip') {
    verdict = 'skip';
  } else if (score >= 80) {
    verdict = 'must_read';
  } else if (score >= 58) {
    verdict = 'skim';
  } else {
    verdict = 'skip';
  }

  return { score, verdict, tractionBonus, usedSubscores };
}

function toStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((v) => String(v)).filter((s) => s.trim().length > 0);
}

function buildSignalCorpus(item: VerifiableItem): string {
  const title = item.title ?? '';
  const summary = item.rawSummary ?? '';
  const content = (item.rawContent ?? '').slice(0, 4500);
  return `${title} ${summary} ${content}`.toLowerCase();
}

function isFrontierLabUrl(canonicalUrl: string | null | undefined): boolean {
  if (!canonicalUrl || !canonicalUrl.trim()) return false;
  try {
    const parsed = new URL(canonicalUrl.trim());
    const host = parsed.hostname.toLowerCase();
    const path = parsed.pathname.toLowerCase();
    if (!host) return false;
    if (
      host === 'openai.com' ||
      host.endsWith('.openai.com') ||
      host === 'anthropic.com' ||
      host.endsWith('.anthropic.com') ||
      host === 'deepmind.google' ||
      host.endsWith('.deepmind.google') ||
      host === 'blog.google' ||
      host.endsWith('.blog.google') ||
      host === 'ai.google.dev' ||
      host.endsWith('.ai.google.dev') ||
      host === 'ai.meta.com' ||
      host === 'llama.com' ||
      host.endsWith('.llama.com') ||
      host.includes('deepseek') ||
      host.includes('qwen')
    ) {
      return true;
    }
    if (host === 'github.com' || host.endsWith('.github.com')) {
      return FRONTIER_GITHUB_ORG_PREFIXES.some((prefix) => path.startsWith(prefix));
    }
    return false;
  } catch {
    const lower = canonicalUrl.toLowerCase();
    return (
      lower.includes('openai.com') ||
      lower.includes('anthropic.com') ||
      lower.includes('deepmind.google') ||
      lower.includes('blog.google') ||
      lower.includes('deepseek') ||
      lower.includes('qwen')
    );
  }
}

function isEngineeringBlogUrl(canonicalUrl: string | null | undefined): boolean {
  if (!canonicalUrl || !canonicalUrl.trim()) return false;
  try {
    const host = new URL(canonicalUrl.trim()).hostname.toLowerCase();
    return host === 'simonwillison.net' || host.endsWith('.simonwillison.net');
  } catch {
    return false;
  }
}

function isGitHubRepoUrl(canonicalUrl: string | null | undefined): boolean {
  if (!canonicalUrl || !canonicalUrl.trim()) return false;
  try {
    const parsed = new URL(canonicalUrl.trim());
    const host = parsed.hostname.toLowerCase();
    if (host !== 'github.com' && !host.endsWith('.github.com')) return false;
    const segments = parsed.pathname.split('/').filter((s) => s.trim().length > 0);
    return segments.length >= 2;
  } catch {
    return canonicalUrl.toLowerCase().includes('github.com/');
  }
}

function isProtectedCoreDevGitHubRepo(canonicalUrl: string | null | undefined): boolean {
  if (!canonicalUrl || !canonicalUrl.trim()) return false;
  try {
    const parsed = new URL(canonicalUrl.trim());
    const host = parsed.hostname.toLowerCase();
    if (host !== 'github.com' && !host.endsWith('.github.com')) return false;
    const path = parsed.pathname.toLowerCase();
    return PROTECTED_CORE_DEV_GITHUB_ORG_PREFIXES.some((prefix) => path.startsWith(prefix));
  } catch {
    return false;
  }
}

export function isNicheRegionalDomainRepo(
  item: VerifiableItem,
  tags: readonly string[] = [],
  extraSummaries: readonly (string | null | undefined)[] = []
): boolean {
  if (!item) return false;
  if (
    isFrontierModelLaunch(item.title, item.canonicalUrl, item.provenance) ||
    isFrontierLabUrl(item.canonicalUrl) ||
    isProtectedCoreDevGitHubRepo(item.canonicalUrl)
  ) {
    return false;
  }
  const prov = (item.provenance ?? '').trim().toLowerCase();
  const isRepoSignal = isGitHubRepoUrl(item.canonicalUrl) || prov === 'github_radar';
  if (!isRepoSignal) return false;

  const parts: string[] = [];
  if (item.title) parts.push(item.title);
  if (item.canonicalUrl) parts.push(item.canonicalUrl);
  if (item.rawSummary) parts.push(item.rawSummary);
  const meta = item.metadata ?? {};
  if (Array.isArray(meta.topics)) {
    for (const topic of meta.topics) {
      if (topic != null) parts.push(String(topic));
    }
  }
  if (typeof meta.repo_full_name === 'string' && meta.repo_full_name.trim()) {
    parts.push(meta.repo_full_name);
  }
  for (const tag of tags) {
    if (tag) parts.push(tag);
  }
  for (const extra of extraSummaries) {
    if (extra && extra.trim()) parts.push(extra);
  }

  const corpus = parts.join(' ').toLowerCase();
  if (!corpus.trim()) return false;

  if (NICHE_DOMAIN_STRONG_MARKERS.some((marker) => corpus.includes(marker))) {
    return true;
  }

  let termMatches = 0;
  for (const pattern of NICHE_DOMAIN_TERM_PATTERNS) {
    if (pattern.test(corpus)) {
      termMatches++;
      if (termMatches >= 2) {
        return true;
      }
    }
  }
  return false;
}

export function applyNicheDomainCap(
  item: VerifiableItem,
  score: number,
  verdict: 'must_read' | 'skim' | 'skip',
  tags: readonly string[] = [],
  extraSummaries: readonly (string | null | undefined)[] = []
): { score: number; verdict: 'must_read' | 'skim' | 'skip' } {
  if (!isNicheRegionalDomainRepo(item, tags, extraSummaries)) {
    return { score, verdict };
  }
  const cappedScore =
    score > NICHE_DOMAIN_SCORE_THRESHOLD ? Math.min(score, NICHE_DOMAIN_SCORE_CAP) : score;
  const cappedVerdict: 'must_read' | 'skim' | 'skip' = verdict === 'must_read' ? 'skim' : verdict;
  return { score: cappedScore, verdict: cappedVerdict };
}

export function isCorporatePrOrCustomerTitle(title: string | null | undefined): boolean {
  if (!title || !title.trim()) return false;
  return CORPORATE_PR_TITLE_REGEX.test(title);
}

export function isFrontierModelLaunch(
  title: string | null | undefined,
  canonicalUrl: string | null | undefined,
  provenance: string | null | undefined
): boolean {
  if (!title || !title.trim()) return false;
  const prov = (provenance ?? '').trim().toLowerCase();
  const isOfficialLabSource = isFrontierLabUrl(canonicalUrl) || prov === 'official';
  if (!isOfficialLabSource) return false;
  if (isCorporatePrOrCustomerTitle(title)) return false;
  if (FLAGSHIP_ARTIFACT_REGEX.test(title)) return true;
  return LAUNCH_VERB_REGEX.test(title) && FRONTIER_MODEL_REGEX.test(title);
}

export function isHandsOnBenchmarkReview(
  title: string | null | undefined,
  rawSummary: string | null | undefined,
  rawContent: string | null | undefined,
  canonicalUrl: string | null | undefined,
  provenance: string | null | undefined
): boolean {
  if (isCorporatePrOrCustomerTitle(title)) return false;
  const contentSlice = (rawContent ?? '').slice(0, 6000);
  const corpus = `${title ?? ''} ${rawSummary ?? ''} ${contentSlice}`.toLowerCase();
  if (!corpus.trim()) return false;

  const namedCount = countDistinctMatches(corpus, NAMED_BENCHMARK_MARKERS);
  const strongCount = countDistinctMatches(corpus, STRONG_EVAL_MARKERS);
  const supportingCount = countDistinctMatches(corpus, SUPPORTING_EVAL_MARKERS);
  const totalCount = strongCount + supportingCount;

  const prov = (provenance ?? '').trim().toLowerCase();
  const isEngineeringSource =
    prov === 'engineering_blog' || prov === 'official' || isEngineeringBlogUrl(canonicalUrl);

  if (isEngineeringSource && namedCount >= 1 && totalCount >= 2) {
    return true;
  }
  if (strongCount >= 2 && totalCount >= 3) {
    return true;
  }
  return isEngineeringSource && strongCount >= 1 && totalCount >= 3;
}

function countDistinctMatches(corpus: string, markers: readonly string[]): number {
  let count = 0;
  for (const marker of markers) {
    if (corpus.includes(marker)) count++;
  }
  return count;
}

function buildSecuritySummary(securityReport: SecurityReport): string {
  if (securityReport.findings.length > 0) {
    return `Security scan flagged ${securityReport.findings.length} finding(s) at ${securityReport.risk_level} risk.`;
  }
  if (securityReport.has_skill_md) {
    return 'SKILL.md inspected with zero risky shell or prompt-injection rule matches.';
  }
  return `Deterministic security scan: ${securityReport.risk_level} risk (0 findings).`;
}

const GENERIC_SECTION_HEADINGS = new Set([
  'overview',
  'introduction',
  'readme',
  'abstract',
  'summary',
  'table of contents',
  'installation',
  'getting started',
  'quick start',
  'quickstart',
  'license',
  'changelog',
  'contributing',
  'usage',
  'features',
]);

function normalizeForComparison(text: string | null | undefined): string {
  if (!text || !text.trim()) return '';
  return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

function cleanSnippetLine(rawLine: string): string {
  if (!rawLine || !rawLine.trim()) return '';
  let text = rawLine.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ');
  text = text.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
  text = text.replace(/<[^>]+>/g, ' ');
  text = text.replace(/^\s*(?:#{1,6}\s+|>+\s*|[-*+]\s+)/, '');
  text = text.replace(/\*\*|__|`/g, '');
  return text.replace(/\s+/g, ' ').trim();
}

function isInformativeCandidate(candidate: string, normalizedTitle: string): boolean {
  if (!candidate || candidate.length < 16) return false;
  const lower = candidate.toLowerCase();
  if (GENERIC_SECTION_HEADINGS.has(lower)) return false;
  if (/^[\s|:\-=*_]+$/.test(candidate) || /^https?:\/\/\S+$/i.test(candidate)) return false;
  if (
    lower.startsWith('manually submitted url (') ||
    lower.startsWith('github repository queued for inspection')
  ) {
    return false;
  }
  if (normalizedTitle && normalizedTitle === normalizeForComparison(candidate)) {
    return false;
  }
  return true;
}

function takeFirstCleanSentences(text: string, maxLen = 165): string {
  const parts = text.split(/(?<=[.!?])\s+|(?<=[。！？])/);
  let selected = '';
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    if (!selected) {
      selected = trimmed;
      if (selected.length >= 50) break;
    } else if (selected.length + 1 + trimmed.length <= maxLen) {
      selected = `${selected} ${trimmed}`;
      break;
    } else {
      break;
    }
  }
  const result = selected || text;
  if (result.length <= maxLen) return result;
  let cut = result.lastIndexOf(' ', maxLen - 3);
  if (cut < Math.floor(maxLen / 2)) {
    cut = maxLen - 3;
  }
  return `${result.slice(0, cut).trim()}...`;
}

function extractFirstInformativeSentence(source: string | null | undefined, title: string): string {
  if (!source || !source.trim()) return '';
  const normalizedTitle = normalizeForComparison(title);
  const withoutCode = source.replace(/```[\s\S]*?```/g, '\n');
  const lines = withoutCode.split(/\r?\n/);
  for (const rawLine of lines) {
    const cleaned = cleanSnippetLine(rawLine);
    if (!isInformativeCandidate(cleaned, normalizedTitle)) {
      continue;
    }
    const sentence = takeFirstCleanSentences(cleaned, 165);
    if (isInformativeCandidate(sentence, normalizedTitle)) {
      return sentence;
    }
  }
  return '';
}

export function extractInformativeSnippet(
  rawSummary: string | null | undefined,
  rawContent: string | null | undefined,
  title: string
): string {
  const fromSummary = extractFirstInformativeSentence(rawSummary, title);
  if (fromSummary) return fromSummary;
  return extractFirstInformativeSentence(rawContent, title);
}

function buildOneLiner(
  item: VerifiableItem,
  meta: Record<string, unknown>,
  stars: number,
  hnPoints: number,
  upvotes: number,
  detectedFiles: string[],
  securityReport: SecurityReport
): string {
  const extracted = extractInformativeSnippet(item.rawSummary, item.rawContent, item.title);
  if (extracted) {
    return extracted;
  }
  if (stars > 0) {
    const lang = typeof meta.language === 'string' ? meta.language.trim() : '';
    const langPart = lang && lang.toLowerCase() !== 'null' ? ` · ${lang}` : '';
    const filesPart =
      detectedFiles.length > 0 ? ` (${detectedFiles.slice(0, 3).join(', ')})` : '';
    return `${item.title} (${stars} GitHub stars${langPart})${filesPart} — ${item.contentType} signal with ${securityReport.risk_level} security risk.`;
  }
  if (hnPoints > 0) {
    const comments = toInt(meta.hn_comments);
    const commentsPart = comments > 0 ? `, ${comments} comments` : '';
    return `${item.title} (${hnPoints} HN points${commentsPart}) — community-validated developer signal.`;
  }
  if (upvotes > 0) {
    const arxivId = typeof meta.arxivId === 'string' ? meta.arxivId.trim() : '';
    const arxivPart = arxivId ? ` · arXiv:${arxivId}` : '';
    return `${item.title} (${upvotes} Hugging Face upvotes${arxivPart}) — high-traction research paper.`;
  }
  return `${item.title} (${item.contentType} · ${item.provenance}) — queued for engineering verification.`;
}

function buildHighlights(
  item: VerifiableItem,
  meta: Record<string, unknown>,
  stars: number,
  hnPoints: number,
  upvotes: number,
  detectedFiles: string[],
  securityReport: SecurityReport,
  isLikelyPrFluff: boolean,
  frontierLaunch: boolean,
  benchmarkReview: boolean
): string[] {
  const highlights: string[] = [
    `Provenance classified as ${item.provenance} (${item.contentType}).`,
  ];
  if (frontierLaunch) {
    highlights.push('Official frontier model launch or flagship release signal.');
  } else if (benchmarkReview) {
    highlights.push(
      'Hands-on engineering evaluation with concrete benchmark, speed, or cost-per-task metrics.'
    );
  }
  if (stars > 0) {
    const lang = typeof meta.language === 'string' ? meta.language.trim() : '';
    highlights.push(
      `GitHub traction: ${stars.toLocaleString('en-US')} stars${
        lang ? ` · Primary language: ${lang}` : ''
      }.`
    );
  }
  if (hnPoints > 0) {
    highlights.push(
      `Community traction: ${hnPoints} Hacker News points (${toInt(meta.hn_comments)} comments).`
    );
  }
  if (upvotes > 0) {
    const arxivId = typeof meta.arxivId === 'string' ? meta.arxivId.trim() : '';
    highlights.push(
      `Hugging Face Daily Papers traction: ${upvotes} upvotes${
        arxivId ? ` · arXiv:${arxivId}` : ''
      }.`
    );
  }
  if (typeof meta.githubRepo === 'string' && meta.githubRepo.trim()) {
    highlights.push(`Includes public code repository: ${meta.githubRepo.trim()}.`);
  }
  if (isLikelyPrFluff) {
    highlights.push(
      'Down-ranked as likely corporate PR, marketing, or event-only announcement with low technical depth.'
    );
  }
  if (detectedFiles.length > 0) {
    highlights.push(`Key repository artifacts detected: ${detectedFiles.join(', ')}.`);
  }
  if (securityReport.findings.length > 0) {
    highlights.push(
      `Security scanner flagged ${securityReport.findings.length} rule match(es) — highest risk: ${securityReport.risk_level}.`
    );
  } else if (securityReport.has_skill_md) {
    highlights.push('SKILL.md inspected with zero risky shell/exfiltration rule matches.');
  }
  return highlights;
}

function inferTags(
  item: VerifiableItem,
  meta: Record<string, unknown>,
  securityReport: SecurityReport,
  frontierLaunch: boolean,
  benchmarkReview: boolean
): string[] {
  const tags = new Set<string>();
  if (item.contentType) tags.add(item.contentType.toLowerCase());
  const corpus = `${item.title ?? ''} ${item.rawSummary ?? ''}`.toLowerCase();
  if (corpus.includes('mcp')) tags.add('mcp');
  if (corpus.includes('skill')) tags.add('agent-skills');
  if (corpus.includes('harness')) tags.add('harness');
  if (corpus.includes('eval')) tags.add('evals');
  if (corpus.includes('agent')) tags.add('ai-agents');
  if (corpus.includes('rag') || corpus.includes('pgvector')) tags.add('retrieval');
  if (corpus.includes('show hn')) tags.add('show-hn');
  if (corpus.includes('system card')) tags.add('system-card');
  if (corpus.includes('technical report')) tags.add('technical-report');
  if (corpus.includes('benchmark') || benchmarkReview) tags.add('benchmarks');
  if (frontierLaunch) tags.add('model-launch');
  if ('arxivId' in meta || toInt(meta.upvotes) > 0) tags.add('paper');
  if (securityReport.has_skill_md) tags.add('skill-md');
  const lang = typeof meta.language === 'string' ? meta.language.trim().toLowerCase() : '';
  if (lang && lang !== 'null') tags.add(lang);
  return Array.from(tags).slice(0, 5);
}

function buildFitScenarios(
  item: VerifiableItem,
  securityReport: SecurityReport,
  isLikelyPrFluff: boolean
): string {
  if (securityReport.risk_level === 'high') {
    return 'Inspect in an isolated sandbox first — automated security rules flagged potentially dangerous commands or prompt-injection patterns.';
  }
  if (isLikelyPrFluff) {
    return 'Likely non-technical corporate PR or event news — safe to skip unless tracking organizational announcements.';
  }
  switch ((item.contentType || 'article').toLowerCase()) {
    case 'skill':
      return 'Teams adopting portable Agent Skills (SKILL.md) who want auditable tool instructions before enabling them in coding agents.';
    case 'harness':
      return 'Engineers designing agent runtimes, MCP tool servers, sandboxes, or reliable multi-step execution harnesses.';
    case 'agent':
      return 'Developers evaluating autonomous coding agents, workflow orchestration loops, and human-in-the-loop ergonomics.';
    case 'repo':
      return 'Builders studying clean OSS system architecture, developer UX, or self-hostable infrastructure patterns.';
    default:
      return 'Engineers staying sharp on production LLM engineering, evals, context design, and practical AI architecture.';
  }
}

export function analyzeItemHeuristically(
  item: VerifiableItem,
  securityReport: SecurityReport
): VerificationResult {
  const meta = item.metadata ?? {};
  const stars = toInt(meta.stars);
  const hnPoints = toInt(meta.hn_points);
  const upvotes = toInt(meta.upvotes);
  const githubRepo = typeof meta.githubRepo === 'string' ? meta.githubRepo.trim() : '';
  const detectedFiles = toStringList(meta.detected_files);

  const signalCorpus = buildSignalCorpus(item);
  const technicalMatches = countDistinctMatches(signalCorpus, TECHNICAL_SIGNAL_MARKERS);
  const prFluffMatches = countDistinctMatches(signalCorpus, PR_FLUFF_MARKERS);
  const hasPaperSignal = upvotes > 0 || 'arxivId' in meta;
  const highRisk = securityReport.risk_level === 'high';
  const frontierLaunch = isFrontierModelLaunch(item.title, item.canonicalUrl, item.provenance);
  const benchmarkReview =
    !frontierLaunch &&
    isHandsOnBenchmarkReview(
      item.title,
      item.rawSummary,
      item.rawContent,
      item.canonicalUrl,
      item.provenance
    );
  const corporatePrTitle = !frontierLaunch && isCorporatePrOrCustomerTitle(item.title);
  const effectivePrFluffMatches = prFluffMatches + (corporatePrTitle ? 1 : 0);
  const isLikelyPrFluff =
    !frontierLaunch &&
    !benchmarkReview &&
    effectivePrFluffMatches > 0 &&
    (technicalMatches === 0 || (corporatePrTitle && technicalMatches <= 1)) &&
    stars < 50 &&
    upvotes < 15;

  let score = 58;
  const prov = (item.provenance || '').toLowerCase();
  if (prov === 'official') score += 16;
  else if (prov === 'engineering_blog') score += 14;
  else if (prov === 'github_radar') score += 6;

  if (stars >= 5000) score += 18;
  else if (stars >= 1000) score += 14;
  else if (stars >= 200) score += 9;
  else if (stars >= 50) score += 4;

  if (hnPoints >= 200) score += 16;
  else if (hnPoints >= 80) score += 10;
  else if (hnPoints >= 40) score += 5;

  if (upvotes >= 100) score += 22;
  else if (upvotes >= 50) score += 16;
  else if (upvotes >= 30) score += 12;
  else if (upvotes >= 10) score += 6;

  if (hasPaperSignal && githubRepo) {
    score += 4;
  }

  if (technicalMatches >= 2) score += 10;
  else if (technicalMatches === 1) score += 5;

  if (isLikelyPrFluff) {
    score -= 34;
  } else if (effectivePrFluffMatches > 0 && technicalMatches === 1 && stars < 50 && upvotes < 15) {
    score -= 16;
  }

  if (securityReport.has_skill_md) score += 5;
  if (
    detectedFiles.some(
      (f) => f.toLowerCase() === 'agents.md' || f.toLowerCase() === 'mcp.json'
    )
  ) {
    score += 4;
  }
  if (detectedFiles.some((f) => f.toLowerCase().includes('test'))) {
    score += 4;
  }

  if (highRisk) {
    score -= 18;
  } else if (securityReport.risk_level === 'medium') {
    score -= 6;
  }

  if (!highRisk && frontierLaunch) {
    score = Math.max(score, FRONTIER_MODEL_LAUNCH_MIN_SCORE);
  } else if (!highRisk && benchmarkReview) {
    score = Math.max(score, BENCHMARK_REVIEW_MIN_SCORE);
  }

  score = Math.max(15, Math.min(97, score));

  let verdict: 'must_read' | 'skim' | 'skip';
  if (highRisk && score < 65) {
    verdict = 'skip';
  } else if (!highRisk && (frontierLaunch || benchmarkReview)) {
    verdict = 'must_read';
  } else if (score >= 78) {
    verdict = 'must_read';
  } else if (score >= 55) {
    verdict = 'skim';
  } else {
    verdict = 'skip';
  }

  const oneLiner = buildOneLiner(item, meta, stars, hnPoints, upvotes, detectedFiles, securityReport);
  const highlights = buildHighlights(
    item,
    meta,
    stars,
    hnPoints,
    upvotes,
    detectedFiles,
    securityReport,
    isLikelyPrFluff,
    frontierLaunch,
    benchmarkReview
  );
  const cleanedTitle = cleanHeadline(item.title);
  const titleIsChinese = containsChineseText(cleanedTitle);
  const oneLinerIsChinese = containsChineseText(oneLiner);
  const highlightsAreChinese = highlights.some((h) => containsChineseText(h));
  const topHighlights = highlights.slice(0, MAX_BILINGUAL_HIGHLIGHTS);
  const tags = inferTags(item, meta, securityReport, frontierLaunch, benchmarkReview);

  const calibrated = applyNicheDomainCap(item, score, verdict, tags, [oneLiner]);
  score = calibrated.score;
  verdict = calibrated.verdict;

  return {
    oneLiner,
    titleZh: titleIsChinese ? cleanedTitle : null,
    titleEn: !titleIsChinese && cleanedTitle ? cleanedTitle : null,
    summaryZh: oneLinerIsChinese ? oneLiner : null,
    summaryEn: !oneLinerIsChinese && oneLiner ? oneLiner : null,
    highlightsZh: highlightsAreChinese ? topHighlights : [],
    highlightsEn: highlightsAreChinese ? [] : topHighlights,
    verdict,
    score,
    highlights,
    fitScenarios: buildFitScenarios(item, securityReport, isLikelyPrFluff),
    tags,
    securityReport,
    securitySummary: buildSecuritySummary(securityReport),
    modelName: 'heuristic-v1',
    analyzedAt: new Date().toISOString(),
  };
}

export const DEFAULT_ANALYSIS_LANGUAGE = 'zh-CN';

export function normalizeAnalysisLanguage(raw?: string | null): string {
  const trimmed = raw?.trim();
  return trimmed ? trimmed : DEFAULT_ANALYSIS_LANGUAGE;
}

export function buildSystemPrompt(analysisLanguage?: string | null): string {
  const normalizedLang = normalizeAnalysisLanguage(analysisLanguage);
  const lower = normalizedLang.toLowerCase();
  let bilingualGuidance: string;
  if (lower.startsWith('en')) {
    bilingualGuidance =
      'Bilingual output contract (single call, ALWAYS populate BOTH Chinese and English fields): ' +
      '- `title_zh`: Natural, punchy, news-style Simplified Chinese headline (16-28 Chinese characters). ' +
      'Remove trailing verbose subtitles or `owner/repo —` boilerplate unless essential; keep iconic product/project names ' +
      '(e.g., deer-flow, Claude Code, Gemini Audio, Antigravity SDK, Lean 4, SKILL.md, MCP, FlashMLA) intact. ' +
      '- `title_en`: Clean, concise English headline (keep/refine concisely if original is English; translate cleanly if original is Chinese). ' +
      '- `summary_zh`: 2-3 sentences of plain, jargon-friendly Simplified Chinese explaining what it is, what problem it solves, ' +
      'and why it matters or how developers can use it. Explain niche English jargon (e.g., harness, sandbox, worktree, formal verification) ' +
      'naturally in plain Chinese or brief parentheses. Never repeat the title verbatim or use vague filler. ' +
      '- `summary_en`: 2-3 crisp, factual English sentences summarizing the core release/finding and practical impact. ' +
      '- `highlights_zh`: Array of up to 3 short, concrete Simplified Chinese bullet takeaways (no fluff). ' +
      '- `highlights_en`: Array of up to 3 short, concrete English bullet takeaways (no fluff). ' +
      '- `oneLiner`: Mirror `summary_zh` when available (or concise, natural technical English hook), and `fitScenarios` / `securitySummary` in concise technical English. ' +
      "Keep `verdict` as 'must_read'|'skim'|'skip' and `tags` as 3-5 concise lowercase slugs. ";
  } else {
    bilingualGuidance =
      'Bilingual output contract (single call, ALWAYS populate BOTH Simplified Chinese 简体中文 and English fields): ' +
      '- `title_zh`: Natural, punchy, news-style Simplified Chinese headline (16-28 Chinese characters, 简体中文). ' +
      'NO trailing verbose subtitle or `owner/repo —` boilerplate unless essential; preserve iconic product/project names ' +
      '(e.g., deer-flow, Claude Code, Gemini Audio, Antigravity SDK, Lean 4, SKILL.md, MCP, Worktree, FlashMLA) verbatim. ' +
      '- `title_en`: Clean, concise English headline (refine/keep concise if original is already clean English; translate cleanly to natural English if original is Chinese). ' +
      '- `summary_zh`: 2-3 sentences of plain, jargon-friendly Simplified Chinese ("说人话") explaining what it is, what concrete problem it solves, ' +
      'and why it matters / how developers can use it; when niche English technical jargon appears (like harness, sandbox, worktree, formal verification), ' +
      'explain it naturally in plain Chinese or with brief parentheses. Explicitly FORBIDDEN to use vague boilerplate like "这是一个开发者工具" or repeat the title verbatim. ' +
      '- `summary_en`: 2-3 crisp, factual English sentences summarizing the core release/finding and practical engineering impact. ' +
      '- `highlights_zh`: Array of up to 3 short, concrete Simplified Chinese bullet takeaways (each <= 35 Chinese characters, no fluff). ' +
      '- `highlights_en`: Array of up to 3 short, concrete English bullet takeaways (no fluff). ' +
      '- `oneLiner`: Set equal to `summary_zh` (legacy compatibility), `highlights`: mirror `highlights_zh`, and `fitScenarios` / `securitySummary`: crisp Simplified Chinese. ' +
      "Keep `verdict` as 'must_read'|'skim'|'skip' and `tags` as 3-5 concise lowercase slugs. ";
  }

  return (
    'You are Fathom, a rigorous staff-engineer signal verification analyst. ' +
    'Evaluate technical depth, real-world engineering leverage, and security hygiene. ' +
    'Scoring policy: ' +
    '1) Major Frontier Model Launches & Core Platform Releases (OpenAI GPT/Codex/o-series, Anthropic Claude/Claude Code, ' +
    'Google Gemini/DeepMind, DeepSeek, Qwen, Meta Llama — titles like "Introducing GPT-6.3 Astra", "Claude ...", ' +
    '"DeepSeek-...", "Gemini ...") are HIGH-VALUE (verdict \'must_read\', score 82-96) for AI developers EVEN WHEN the RSS excerpt is brief; ' +
    'NEVER dismiss a flagship model launch as marketing fluff just because the feed omitted the full blog text. ' +
    '2) Hands-on Engineering Evaluations & Benchmarks (articles comparing concrete benchmarks like Terminal-Bench, SWE-bench, ' +
    'or Artificial Analysis, cost-per-task, latency, API speed/limits, or real coding experiments from engineering blogs such as Simon Willison) ' +
    "are HIGH-VALUE (verdict 'must_read', score 78-92). " +
    '3) Also boost genuine technical reports, System Cards, architecture deep-dives, postmortems, benchmarks/evals, ' +
    'Agent/Harness/Skill engineering posts, open-weight releases, and high-upvote research papers ' +
    "(verdict 'must_read', score >= 80). " +
    "4) Still penalize LOW (verdict 'skip', score 10-35) pure marketing, corporate PR, enterprise customer case studies " +
    '("How <Company> and OpenAI..."), partnership/sponsorship/award/funding/hiring/policy/board/office/event-only announcements ' +
    'from AI lab blogs, automated canary builds with no changelog, and casual non-technical chat threads when they lack concrete engineering substance. ' +
    '5) Audience Generality & Broad Developer Utility: ' +
    "Score 80-100 (verdict 'must_read') is STRICTLY reserved for broadly applicable AI/software engineering signals — " +
    'frontier model launches/evals, widely reusable agent harnesses/frameworks/SDKs, general-purpose developer/CLI/MCP tools, ' +
    'architecture/performance breakthroughs, or widely applicable engineering practices. ' +
    "Ultra-niche, single-country/regional, or non-software domain dataset/registry repositories (e.g., a single country's statutes/laws, " +
    'local tax/municipal/electoral data, narrow legal/medical/academic corpora where MCP or SKILL.md is only a secondary query interface) ' +
    "MUST NOT receive 'must_read' (>= 80), even if the README is highly rigorous, has zero marketing fluff, or passes SKILL.md security checks; " +
    "cap them at score 60-72 with verdict 'skim'. " +
    '6) 4-Dimension Subscore Rubric & Anti-Anchoring Calibration: ' +
    'Always populate `subscores` with 4 independent integer ratings (1-10): ' +
    '- `technical_depth` (1-10): engineering originality, architectural depth, benchmarks, or concrete proof (1-3 shallow/wrapper, 4-6 incremental, 7-8 strong engineering, 9-10 breakthrough). ' +
    '- `practical_utility` (1-10): how directly useful/adoptable this is for developers today (1-3 abstract/hype, 4-6 situational, 7-8 immediately useful tool/pattern, 9-10 daily-driver must-have). ' +
    '- `audience_breadth` (1-10): generality across AI & software engineers (1-3 ultra-niche regional/single-jurisdiction/hobby dataset, 4-6 narrow sub-domain, 7-8 broad AI/dev engineering, 9-10 industry-wide impact). ' +
    '- `source_authority` (1-10): first-party primary signal vs secondary recap (1-4 aggregator/hearsay/fluff, 5-7 indie release or community discussion, 8-10 official lab release, foundational paper, or deeply verified primary engineering writeup). ' +
    'Score each of the 4 dimensions independently using the full 1-10 range — do NOT default every good item to identical numbers (like 8/8/8/8) or anchor monolithic scores to fixed bucket integers; differentiate sharply between flagship releases, high-leverage tools, incremental updates, and niche scripts. ' +
    bilingualGuidance +
    'Return ONLY valid JSON with keys: title_zh (string), title_en (string), summary_zh (string), summary_en (string), ' +
    'highlights_zh (array of up to 3 concise strings), highlights_en (array of up to 3 concise strings), ' +
    "oneLiner (string), verdict ('must_read'|'skim'|'skip'), " +
    'subscores (object with integer 1-10 keys: technical_depth, practical_utility, audience_breadth, source_authority), ' +
    'score (int 0-100), highlights (array of up to 3 concise strings), fitScenarios (string), ' +
    'tags (array of 3-5 lowercase tags), securitySummary (string).'
  );
}

export function stripHtmlAndBadgeNoise(raw: string | null | undefined): string {
  if (!raw) return '';
  let text = raw.replace(/\r\n?/g, '\n');
  // Strip HTML comments and non-content blocks
  text = text.replace(/<!--[\s\S]*?-->/g, ' ');
  text = text.replace(/<(script|style|svg)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');
  // Strip linked markdown badges [![alt](img)](link) and standalone markdown images/badges ![alt](img)
  text = text.replace(/\[!\[[^\]]*\]\([^)]*\)\]\([^)]*\)/g, ' ');
  text = text.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ');
  // Preserve line breaks for block-level HTML tags, then strip remaining HTML tags
  text = text.replace(
    /<\/?(?:p|div|br|tr|li|h[1-6]|section|article|header|footer|table|thead|tbody|blockquote|pre|hr)\b[^>]*>/gi,
    '\n'
  );
  text = text.replace(/<[^>]+>/g, ' ');
  // Decode common HTML entities
  text = text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");
  // Normalize horizontal whitespace per line and collapse excessive blank lines
  text = text
    .split('\n')
    .map((line) => line.replace(/[ \t]{2,}/g, ' ').trim())
    .join('\n');
  return text.replace(/\n{3,}/g, '\n\n').trim();
}

function findCleanBackwardCut(text: string, limit: number): number {
  if (text.length <= limit) return text.length;
  const minCut = Math.floor(limit * 0.8);
  const slice = text.slice(0, limit);
  const lastNewline = slice.lastIndexOf('\n');
  if (lastNewline >= minCut) return lastNewline;
  for (let i = limit - 1; i >= minCut; i--) {
    const ch = slice[i];
    if (ch === '。' || ch === '！' || ch === '？') {
      return i + 1;
    }
    if ((ch === '.' || ch === '!' || ch === '?') && (i + 1 === limit || /\s/.test(slice[i + 1]))) {
      return i + 1;
    }
  }
  const lastSpace = slice.lastIndexOf(' ');
  if (lastSpace >= minCut) return lastSpace;
  return limit;
}

function findCleanForwardStart(text: string, maxSkip: number): number {
  const limit = Math.min(text.length, maxSkip);
  const firstNewline = text.indexOf('\n');
  if (firstNewline >= 0 && firstNewline < limit) {
    return firstNewline + 1;
  }
  for (let i = 0; i < limit; i++) {
    const ch = text[i];
    if (ch === '。' || ch === '！' || ch === '？') {
      return i + 1;
    }
    if ((ch === '.' || ch === '!' || ch === '?') && i + 1 < text.length && /\s/.test(text[i + 1])) {
      return i + 2;
    }
  }
  const firstSpace = text.indexOf(' ');
  if (firstSpace >= 0 && firstSpace < limit) {
    return firstSpace + 1;
  }
  return 0;
}

export function truncatePromptText(raw: string | null | undefined, maxChars: number): string {
  const cleaned = stripHtmlAndBadgeNoise(raw);
  if (!cleaned || maxChars <= 0) return '';
  if (cleaned.length <= maxChars) return cleaned;
  if (maxChars === 1) return '…';
  const budget = maxChars - 1;
  const cut = findCleanBackwardCut(cleaned, budget);
  const head = cleaned.slice(0, cut).trimEnd();
  return `${head}…`.slice(0, maxChars);
}

export function truncatePromptContentHeadTail(
  raw: string | null | undefined,
  maxChars: number = MAX_LLM_RAW_CONTENT_CHARS,
  headChars: number = LLM_RAW_CONTENT_HEAD_CHARS,
  tailChars: number = LLM_RAW_CONTENT_TAIL_CHARS
): string {
  const cleaned = stripHtmlAndBadgeNoise(raw);
  if (!cleaned || maxChars <= 0) return '';
  if (cleaned.length <= maxChars) return cleaned;

  const sep = PROMPT_TRUNCATION_SEPARATOR;
  if (maxChars <= sep.length + 20) {
    return truncatePromptText(cleaned, maxChars);
  }

  const headBudget = Math.max(0, Math.min(headChars, maxChars) - sep.length);
  const tailBudget = Math.max(0, Math.min(tailChars, maxChars - headBudget - sep.length));
  if (tailBudget <= 0) {
    return truncatePromptText(cleaned, maxChars);
  }

  const headCut = findCleanBackwardCut(cleaned, headBudget);
  const head = cleaned.slice(0, headCut).trimEnd();

  const tailRaw = cleaned.slice(cleaned.length - tailBudget);
  const tailStart = findCleanForwardStart(tailRaw, Math.floor(tailBudget * 0.2));
  const tail = tailRaw.slice(tailStart).trimStart();

  const combined = `${head}${sep}${tail}`;
  return combined.length <= maxChars ? combined : combined.slice(0, maxChars);
}

function sanitizeMetadataForPrompt(
  metadata: Record<string, unknown> | null | undefined
): Record<string, unknown> {
  if (!metadata) return {};
  const lean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(metadata)) {
    if (key === 'skill_md_content') {
      continue;
    }
    if (typeof value === 'string') {
      lean[key] =
        value.length > MAX_LLM_METADATA_STRING_CHARS
          ? truncatePromptText(value, MAX_LLM_METADATA_STRING_CHARS)
          : value;
    } else {
      lean[key] = value;
    }
  }
  return lean;
}

export function buildUserPrompt(item: VerifiableItem, securityReport: SecurityReport): string {
  const meta = item.metadata ?? {};
  const rawSkillMd = typeof meta.skill_md_content === 'string' ? meta.skill_md_content : '';
  const summary = truncatePromptText(item.rawSummary ?? '', MAX_LLM_RAW_SUMMARY_CHARS);
  const rawSource = item.rawContent && item.rawContent.trim() ? item.rawContent : item.rawSummary ?? '';
  const excerpt = truncatePromptContentHeadTail(
    rawSource,
    MAX_LLM_RAW_CONTENT_CHARS,
    LLM_RAW_CONTENT_HEAD_CHARS,
    LLM_RAW_CONTENT_TAIL_CHARS
  );
  const skillMdExcerpt = truncatePromptText(rawSkillMd, MAX_LLM_SKILL_MD_CHARS);
  const leanMeta = sanitizeMetadataForPrompt(meta);

  const lines = [
    `Title: ${item.title}`,
    `URL: ${item.canonicalUrl}`,
    `Content Type: ${item.contentType}`,
    `Provenance: ${item.provenance}`,
    `Author: ${item.author}`,
    `Metadata: ${JSON.stringify(leanMeta)}`,
    `Deterministic Security Scan: risk_level=${securityReport.risk_level}, has_skill_md=${securityReport.has_skill_md}, findings=${securityReport.findings.length}`,
    `Summary: ${summary}`,
    'Content Excerpt:',
    excerpt,
  ];
  if (skillMdExcerpt) {
    lines.push('SKILL.md Excerpt:', skillMdExcerpt);
  }
  if (excerpt.length < 250) {
    lines.push(
      'Note: Feed excerpt is brief; evaluate importance using title, provenance, and URL without penalizing major model launches for short RSS teasers.'
    );
  }
  return lines.join('\n');
}

function stripCodeFences(text: string): string {
  let trimmed = text.trim();
  if (trimmed.startsWith('```')) {
    const firstNewline = trimmed.indexOf('\n');
    if (firstNewline > 0) {
      trimmed = trimmed.slice(firstNewline + 1);
    }
    if (trimmed.endsWith('```')) {
      trimmed = trimmed.slice(0, -3);
    }
  }
  return trimmed.trim();
}

export async function analyzeItem(
  item: VerifiableItem,
  securityReport: SecurityReport,
  env?: Partial<WorkerEnv>
): Promise<VerificationResult> {
  const apiKey = env?.FATHOM_LLM_API_KEY?.trim();
  if (!apiKey) {
    return analyzeItemHeuristically(item, securityReport);
  }

  const baseUrl = (env?.FATHOM_LLM_BASE_URL?.trim() || DEFAULT_LLM_BASE_URL).replace(/\/+$/, '');
  const model = env?.FATHOM_LLM_MODEL?.trim() || DEFAULT_LLM_MODEL;
  const analysisLanguage = normalizeAnalysisLanguage(env?.FATHOM_ANALYSIS_LANGUAGE);

  try {
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: buildSystemPrompt(analysisLanguage) },
          { role: 'user', content: buildUserPrompt(item, securityReport) },
        ],
      }),
      signal: AbortSignal.timeout(30_000),
    });

    if (!response.ok) {
      throw new Error(`LLM HTTP ${response.status}`);
    }

    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = payload?.choices?.[0]?.message?.content?.trim() ?? '';
    if (!content) {
      throw new Error('Empty LLM completion content');
    }

    const parsed = JSON.parse(stripCodeFences(content)) as Record<string, unknown>;
    return parseLlmVerificationPayload(item, securityReport, parsed, model, analysisLanguage);
  } catch {
    return analyzeItemHeuristically(item, securityReport);
  }
}

export function parseLlmVerificationPayload(
  item: VerifiableItem,
  securityReport: SecurityReport,
  parsed: Record<string, unknown>,
  modelName: string,
  analysisLanguage: string = DEFAULT_ANALYSIS_LANGUAGE
): VerificationResult {
  const rawOneLiner = readStringField(parsed, 'one_liner', 'oneLiner');
  let titleZh = readStringField(parsed, 'title_zh', 'titleZh');
  let titleEn = readStringField(parsed, 'title_en', 'titleEn');
  let summaryZh = readStringField(parsed, 'summary_zh', 'summaryZh');
  let summaryEn = readStringField(parsed, 'summary_en', 'summaryEn');

  const cleanedItemTitle = cleanHeadline(item.title);
  if (!titleZh && containsChineseText(cleanedItemTitle)) {
    titleZh = cleanedItemTitle;
  }
  if (!titleEn && cleanedItemTitle && !containsChineseText(cleanedItemTitle)) {
    titleEn = cleanedItemTitle;
  }
  if (!summaryZh && containsChineseText(rawOneLiner)) {
    summaryZh = rawOneLiner;
  }
  if (!summaryEn && rawOneLiner && !containsChineseText(rawOneLiner)) {
    summaryEn = rawOneLiner;
  }

  const oneLiner = summaryZh || rawOneLiner || summaryEn || cleanedItemTitle || item.title;

  const rawVerdictStr = String(parsed.verdict ?? 'skim').toLowerCase();
  const rawVerdict: 'must_read' | 'skim' | 'skip' =
    rawVerdictStr === 'must_read' || rawVerdictStr === 'skim' || rawVerdictStr === 'skip'
      ? rawVerdictStr
      : 'skim';

  const legacyScore =
    readOptionalNumericInt(parsed, 'score', 'relevance_score') ?? 65;
  const subscores = extractSubscores(parsed);
  const synthesized = computeCalibratedScore(item, subscores, legacyScore, rawVerdict);
  let score = synthesized.score;
  let verdict: 'must_read' | 'skim' | 'skip' = synthesized.verdict;

  const highRisk = securityReport.risk_level === 'high';
  if (!highRisk && isFrontierModelLaunch(item.title, item.canonicalUrl, item.provenance)) {
    score = Math.max(score, FRONTIER_MODEL_LAUNCH_MIN_SCORE);
    verdict = 'must_read';
  } else if (
    !highRisk &&
    isHandsOnBenchmarkReview(
      item.title,
      item.rawSummary,
      item.rawContent,
      item.canonicalUrl,
      item.provenance
    )
  ) {
    score = Math.max(score, BENCHMARK_REVIEW_MIN_SCORE);
    verdict = 'must_read';
  }

  const legacyHighlights = readStringArrayField(parsed, Number.MAX_SAFE_INTEGER, 'highlights');
  let highlightsZh = readStringArrayField(
    parsed,
    MAX_BILINGUAL_HIGHLIGHTS,
    'highlights_zh',
    'highlightsZh'
  );
  let highlightsEn = readStringArrayField(
    parsed,
    MAX_BILINGUAL_HIGHLIGHTS,
    'highlights_en',
    'highlightsEn'
  );

  if (
    highlightsZh.length === 0 &&
    legacyHighlights.length > 0 &&
    legacyHighlights.some((h) => containsChineseText(h))
  ) {
    highlightsZh = legacyHighlights.slice(0, MAX_BILINGUAL_HIGHLIGHTS);
  }
  if (
    highlightsEn.length === 0 &&
    legacyHighlights.length > 0 &&
    legacyHighlights.every((h) => !containsChineseText(h))
  ) {
    highlightsEn = legacyHighlights.slice(0, MAX_BILINGUAL_HIGHLIGHTS);
  }

  const highlights =
    highlightsZh.length > 0
      ? [...highlightsZh]
      : legacyHighlights.length > 0
        ? [...legacyHighlights]
        : highlightsEn.length > 0
          ? [...highlightsEn]
          : [oneLiner];

  const rawFit = readStringField(parsed, 'fit_scenarios', 'fitScenarios');
  const defaultFitScenarios = analysisLanguage.toLowerCase().startsWith('en')
    ? 'Useful for engineers evaluating tooling and patterns in this domain.'
    : '适合评估该领域工程工具与架构实践的研发工程师参考。';
  const fitScenarios = rawFit || defaultFitScenarios;

  const tags = Array.isArray(parsed.tags)
    ? parsed.tags
        .map((t) => String(t).trim().toLowerCase())
        .filter((t) => t.length > 0)
    : [];

  const calibrated = applyNicheDomainCap(item, score, verdict, tags, [
    summaryEn,
    summaryZh,
    oneLiner,
  ]);
  score = calibrated.score;
  verdict = calibrated.verdict;

  const rawSecSummary = readStringField(parsed, 'securitySummary', 'security_summary');
  const securitySummary = rawSecSummary || buildSecuritySummary(securityReport);

  return {
    oneLiner,
    titleZh: titleZh || null,
    titleEn: titleEn || null,
    summaryZh: summaryZh || null,
    summaryEn: summaryEn || null,
    highlightsZh,
    highlightsEn,
    verdict,
    score,
    highlights,
    fitScenarios,
    tags,
    securityReport,
    securitySummary,
    modelName,
    analyzedAt: new Date().toISOString(),
  };
}
