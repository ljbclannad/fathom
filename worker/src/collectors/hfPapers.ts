import type { SourceItem } from '../types';
import { canonicalizeUrl, type CollectedSignal } from './github';

export const DEFAULT_HF_PAPERS_ENDPOINT = 'https://huggingface.co/api/daily_papers';
const HF_PAPER_URL_PREFIX = 'https://huggingface.co/papers/';
const ARXIV_URL_PREFIX = 'https://arxiv.org/abs/';

interface HfAuthorObj {
  name?: string;
}

interface HfOrgObj {
  fullname?: string;
  name?: string;
}

interface HfPaperObj {
  id?: string;
  title?: string;
  summary?: string;
  ai_summary?: string;
  upvotes?: number;
  authors?: Array<string | HfAuthorObj>;
  organization?: HfOrgObj;
  publishedAt?: string;
  submittedOnDailyAt?: string;
  githubRepo?: string;
  projectPage?: string;
}

interface HfDailyPaperEntry extends HfPaperObj {
  paper?: HfPaperObj;
  numComments?: number;
}

function parseIntConfig(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number.parseInt(value.trim(), 10);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function normalizeWhitespace(text: string | null | undefined): string {
  return text ? text.replace(/\s+/g, ' ').trim() : '';
}

function firstNonBlank(...values: Array<string | null | undefined>): string {
  for (const v of values) {
    if (v && v.trim()) return v.trim();
  }
  return '';
}

function truncateText(text: string, max: number): string {
  if (!text) return '';
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

function parseIsoOrNow(raw: string): string {
  if (raw) {
    const ms = Date.parse(raw);
    if (!Number.isNaN(ms)) {
      return new Date(ms).toISOString();
    }
  }
  return new Date().toISOString();
}

function extractAuthors(authorsNode: Array<string | HfAuthorObj> | undefined): string[] {
  if (!Array.isArray(authorsNode)) return [];
  const names: string[] = [];
  for (const author of authorsNode) {
    const name = typeof author === 'string' ? author.trim() : author?.name?.trim() ?? '';
    if (name) names.push(name);
  }
  return names;
}

function formatAuthorDisplay(authors: string[], organization: string): string {
  if (authors.length > 0) {
    if (authors.length <= 4) return authors.join(', ');
    return `${authors.slice(0, 4).join(', ')} et al.`;
  }
  return organization || 'Hugging Face Papers';
}

function buildContentBody(
  summary: string,
  paperId: string,
  arxivUrl: string,
  githubRepo: string,
  authors: string[],
  organization: string,
  upvotes: number
): string {
  const lines: string[] = [];
  if (summary) {
    lines.push(summary, '');
  }
  lines.push(`- arXiv: ${paperId} (${arxivUrl})`);
  lines.push(`- Hugging Face Upvotes: ${upvotes}`);
  if (githubRepo) {
    lines.push(`- GitHub Repository: ${githubRepo}`);
  }
  if (organization) {
    lines.push(`- Organization: ${organization}`);
  }
  if (authors.length > 0) {
    lines.push(`- Authors: ${authors.join(', ')}`);
  }
  return lines.join('\n').trim();
}

export function parseDailyPapersResponse(
  raw: string | HfDailyPaperEntry[] | { papers?: HfDailyPaperEntry[] },
  minUpvotes = 30,
  maxItems = 10,
  defaultContentType = 'article',
  provenance = 'community'
): CollectedSignal[] {
  if (!raw) return [];
  const parsed = typeof raw === 'string' ? (JSON.parse(raw) as unknown) : raw;
  const entries: HfDailyPaperEntry[] = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as { papers?: unknown }).papers)
      ? ((parsed as { papers: HfDailyPaperEntry[] }).papers ?? [])
      : [];

  if (entries.length === 0) return [];

  const seenIds = new Set<string>();
  const candidates: Array<{ upvotes: number; publishedMs: number; signal: CollectedSignal }> = [];

  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;
    const paper: HfPaperObj = entry.paper && typeof entry.paper === 'object' ? entry.paper : entry;

    const paperId = paper.id?.trim() ?? '';
    if (!paperId || seenIds.has(paperId)) continue;
    seenIds.add(paperId);

    const title = normalizeWhitespace(firstNonBlank(paper.title, entry.title));
    if (!title) continue;

    const upvotes = Number(
      typeof paper.upvotes === 'number' ? paper.upvotes : (entry.upvotes ?? 0)
    );
    if (upvotes < minUpvotes) continue;

    const summary = normalizeWhitespace(
      firstNonBlank(paper.summary, entry.summary, paper.ai_summary)
    );
    const authors = extractAuthors(paper.authors);
    const orgObj = paper.organization ?? entry.organization;
    const organization = firstNonBlank(orgObj?.fullname, orgObj?.name);
    const authorDisplay = formatAuthorDisplay(authors, organization);

    const publishedAt = parseIsoOrNow(
      firstNonBlank(paper.publishedAt, entry.publishedAt, paper.submittedOnDailyAt)
    );
    const publishedMs = Date.parse(publishedAt) || 0;

    const canonicalUrl = `${HF_PAPER_URL_PREFIX}${paperId}`;
    const arxivUrl = `${ARXIV_URL_PREFIX}${paperId}`;
    const rawGithubRepo = firstNonBlank(paper.githubRepo, entry.githubRepo);
    const githubRepo = rawGithubRepo ? canonicalizeUrl(rawGithubRepo) : '';
    const projectPage = firstNonBlank(paper.projectPage, entry.projectPage);
    const numComments = Number(entry.numComments ?? 0);

    const metadata: Record<string, unknown> = {
      source_type: 'hf_papers',
      upvotes,
      arxivId: paperId,
      arxivUrl,
    };
    if (githubRepo) metadata.githubRepo = githubRepo;
    if (authors.length > 0) metadata.authors = authors;
    if (organization) metadata.organization = organization;
    if (numComments > 0) metadata.numComments = numComments;
    if (projectPage) metadata.projectPage = projectPage;

    const rawSummary = summary
      ? truncateText(summary, 400)
      : `Hugging Face Daily Paper (${upvotes} upvotes, arXiv:${paperId}).`;
    const rawContent = buildContentBody(
      summary,
      paperId,
      arxivUrl,
      githubRepo,
      authors,
      organization,
      upvotes
    );

    candidates.push({
      upvotes,
      publishedMs,
      signal: {
        canonicalUrl,
        contentType: defaultContentType,
        provenance,
        title,
        author: authorDisplay,
        rawSummary,
        rawContent: truncateText(rawContent, 20_000),
        metadata,
        publishedAt,
      },
    });
  }

  candidates.sort((a, b) => b.upvotes - a.upvotes || b.publishedMs - a.publishedMs);
  const limit = maxItems > 0 ? Math.min(maxItems, candidates.length) : candidates.length;
  return candidates.slice(0, limit).map((c) => c.signal);
}

export async function collectHfPapers(source: SourceItem): Promise<CollectedSignal[]> {
  const cfg = source.configJson ?? {};
  const minUpvotes = parseIntConfig(cfg.minUpvotes, 30);
  const maxItems = parseIntConfig(cfg.maxItems, 10);
  const defaultContentType = String(cfg.defaultContentType ?? 'article');
  const provenance = String(cfg.provenance ?? 'community');
  const endpoint = source.endpoint?.trim() || DEFAULT_HF_PAPERS_ENDPOINT;

  const response = await fetch(endpoint, {
    headers: {
      'User-Agent': 'Fathom-Worker',
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) {
    throw new Error(`HF Daily Papers HTTP ${response.status} for ${endpoint}`);
  }
  const rawJson = await response.text();
  return parseDailyPapersResponse(rawJson, minUpvotes, maxItems, defaultContentType, provenance);
}
