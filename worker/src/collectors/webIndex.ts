import type { SourceItem } from '../types';
import { canonicalizeUrl, type CollectedSignal } from './github';
import { stripHtmlTags } from './rss';

function parseIntConfig(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number.parseInt(value.trim(), 10);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function truncateText(value: string, max: number): string {
  if (!value) return '';
  return value.length <= max ? value : `${value.slice(0, max - 1)}…`;
}

function parsePrefixList(listVal: unknown, singleVal: unknown): string[] {
  const result: string[] = [];
  if (Array.isArray(listVal)) {
    for (const item of listVal) {
      if (typeof item === 'string' && item.trim()) {
        result.push(item.trim());
      }
    }
  } else if (typeof listVal === 'string' && listVal.trim()) {
    for (const part of listVal.split(',')) {
      if (part.trim()) result.push(part.trim());
    }
  }
  if (typeof singleVal === 'string' && singleVal.trim()) {
    result.push(singleVal.trim());
  }
  return result;
}

function resolveAndFilterUrl(
  rawHref: string,
  baseUrl: string,
  canonicalBase: string,
  includePrefixes: string[],
  excludePrefixes: string[]
): string | null {
  if (!rawHref || !rawHref.trim()) return null;
  let resolved: URL;
  try {
    resolved = new URL(rawHref.trim(), baseUrl);
  } catch {
    return null;
  }
  if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
    return null;
  }
  const canonicalUrl = canonicalizeUrl(resolved.toString());
  if (canonicalUrl === canonicalBase) {
    return null;
  }

  const pathname = resolved.pathname || '';
  for (const excluded of excludePrefixes) {
    if (excluded && pathname.startsWith(excluded)) {
      return null;
    }
  }
  if (includePrefixes.length === 0) {
    return pathname && pathname !== '/' ? canonicalUrl : null;
  }
  for (const included of includePrefixes) {
    if (included && pathname.startsWith(included) && pathname.length > included.length) {
      return canonicalUrl;
    }
  }
  return null;
}

interface ExtractedAnchor {
  href: string;
  text: string;
}

function extractAnchors(htmlChunk: string): ExtractedAnchor[] {
  const anchors: ExtractedAnchor[] = [];
  const regex = /<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))[^>]*>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(htmlChunk)) !== null) {
    const href = (match[1] ?? match[2] ?? match[3] ?? '').trim();
    const text = stripHtmlTags(match[4] ?? '');
    if (href) {
      anchors.push({ href, text });
    }
  }
  return anchors;
}

function extractPublishedAtFromArticle(articleHtml: string): string {
  const timeMatch = /<time\b([^>]*)>([\s\S]*?)<\/time>/i.exec(articleHtml);
  if (!timeMatch) return new Date().toISOString();

  const attrs = timeMatch[1] ?? '';
  const dtMatch = /\bdatetime\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i.exec(attrs);
  const rawDatetime = (dtMatch?.[1] ?? dtMatch?.[2] ?? dtMatch?.[3] ?? '').trim();
  if (rawDatetime) {
    const ms = Date.parse(rawDatetime);
    if (!Number.isNaN(ms)) return new Date(ms).toISOString();
  }

  const innerText = stripHtmlTags(timeMatch[2] ?? '');
  if (innerText) {
    const ms = Date.parse(innerText);
    if (!Number.isNaN(ms)) return new Date(ms).toISOString();
  }
  return new Date().toISOString();
}

function extractTitleFromArticle(articleHtml: string, anchorText: string): string {
  if (anchorText.length >= 4) return anchorText;
  const headingMatch = /<h[1-4]\b[^>]*>([\s\S]*?)<\/h[1-4]>/i.exec(articleHtml);
  if (headingMatch) {
    const headingText = stripHtmlTags(headingMatch[1]);
    if (headingText) return headingText;
  }
  return anchorText;
}

function extractSummaryFromArticle(
  articleHtml: string,
  title: string,
  defaultAuthor: string
): string {
  const pRegex = /<p\b[^>]*>([\s\S]*?)<\/p>/gi;
  let match: RegExpExecArray | null;
  while ((match = pRegex.exec(articleHtml)) !== null) {
    const text = stripHtmlTags(match[1]);
    if (text.length >= 25 && text.toLowerCase() !== title.toLowerCase()) {
      return text;
    }
  }
  return `${title} — official technical post from ${defaultAuthor}.`;
}

export function parseWebIndexHtml(
  html: string,
  baseUrl: string,
  defaultAuthor = 'Engineering Blog',
  defaultContentType = 'article',
  provenance = 'official',
  maxItems = 10,
  includePrefixes: string[] = [],
  excludePrefixes: string[] = []
): CollectedSignal[] {
  if (!html || !html.trim()) return [];

  const canonicalBase = canonicalizeUrl(baseUrl);
  const limit = maxItems > 0 ? maxItems : 10;
  const results: CollectedSignal[] = [];
  const seenUrls = new Set<string>();

  // Primary pass: semantic <article> cards (e.g. Anthropic Engineering, Next.js/CMS blogs)
  const articleRegex = /<article\b[^>]*>([\s\S]*?)<\/article>/gi;
  let artMatch: RegExpExecArray | null;
  while ((artMatch = articleRegex.exec(html)) !== null && results.length < limit) {
    const articleHtml = artMatch[1];

    // Prefer anchors inside h1-h4 headings first
    let chosen: { canonicalUrl: string; text: string } | null = null;
    const headingRegex = /<h[1-4]\b[^>]*>([\s\S]*?)<\/h[1-4]>/gi;
    let hMatch: RegExpExecArray | null;
    while ((hMatch = headingRegex.exec(articleHtml)) !== null && !chosen) {
      for (const anchor of extractAnchors(hMatch[1])) {
        const canonicalUrl = resolveAndFilterUrl(
          anchor.href,
          baseUrl,
          canonicalBase,
          includePrefixes,
          excludePrefixes
        );
        if (canonicalUrl) {
          chosen = { canonicalUrl, text: anchor.text };
          break;
        }
      }
    }

    // Fallback to any anchor inside <article>
    if (!chosen) {
      for (const anchor of extractAnchors(articleHtml)) {
        const canonicalUrl = resolveAndFilterUrl(
          anchor.href,
          baseUrl,
          canonicalBase,
          includePrefixes,
          excludePrefixes
        );
        if (canonicalUrl) {
          chosen = { canonicalUrl, text: anchor.text };
          break;
        }
      }
    }

    if (!chosen || seenUrls.has(chosen.canonicalUrl)) continue;
    const title = extractTitleFromArticle(articleHtml, chosen.text);
    if (title.length < 4) continue;

    seenUrls.add(chosen.canonicalUrl);
    const publishedAt = extractPublishedAtFromArticle(articleHtml);
    const summary = extractSummaryFromArticle(articleHtml, title, defaultAuthor);

    results.push({
      canonicalUrl: chosen.canonicalUrl,
      contentType: defaultContentType,
      provenance,
      title,
      author: defaultAuthor,
      rawSummary: truncateText(summary, 400),
      rawContent: truncateText(summary, 20_000),
      metadata: {
        source_format: 'web_index',
        index_url: canonicalBase,
        source_name: defaultAuthor,
      },
      publishedAt,
    });
  }

  // Fallback pass: scan body/main links when page has no <article> cards
  if (results.length === 0) {
    const mainMatch = /<main\b[^>]*>([\s\S]*?)<\/main>/i.exec(html);
    const scope = (mainMatch ? mainMatch[1] : html)
      .replace(/<(?:nav|header|footer|script|style)\b[^>]*>[\s\S]*?<\/(?:nav|header|footer|script|style)>/gi, ' ');

    for (const anchor of extractAnchors(scope)) {
      if (results.length >= limit) break;
      const canonicalUrl = resolveAndFilterUrl(
        anchor.href,
        baseUrl,
        canonicalBase,
        includePrefixes,
        excludePrefixes
      );
      if (!canonicalUrl || seenUrls.has(canonicalUrl)) continue;
      if (anchor.text.length < 6) continue;

      seenUrls.add(canonicalUrl);
      const summary = `${anchor.text} — published on ${defaultAuthor}.`;
      results.push({
        canonicalUrl,
        contentType: defaultContentType,
        provenance,
        title: anchor.text,
        author: defaultAuthor,
        rawSummary: truncateText(summary, 400),
        rawContent: truncateText(summary, 20_000),
        metadata: {
          source_format: 'web_index',
          index_url: canonicalBase,
          source_name: defaultAuthor,
        },
        publishedAt: new Date().toISOString(),
      });
    }
  }

  return results;
}

export async function collectWebIndex(source: SourceItem): Promise<CollectedSignal[]> {
  const endpoint = source.endpoint?.trim() ?? '';
  if (!endpoint) {
    return [];
  }

  const cfg = source.configJson ?? {};
  const maxItems = parseIntConfig(cfg.maxItems, 10);
  const defaultContentType = String(cfg.defaultContentType ?? 'article');
  const provenance = String(cfg.provenance ?? 'official');
  const defaultAuthor =
    (typeof cfg.defaultAuthor === 'string' && cfg.defaultAuthor.trim()) ||
    source.name?.trim() ||
    'Engineering Blog';
  const includePrefixes = parsePrefixList(cfg.linkPrefixes, cfg.linkPrefix);
  const excludePrefixes = parsePrefixList(cfg.excludePrefixes, cfg.excludePrefix);

  try {
    const response = await fetch(endpoint, {
      headers: {
        'User-Agent': 'FathomRadar/0.2 (+https://github.com/fathom-radar/fathom)',
        Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
      },
      signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) {
      return [];
    }
    const html = await response.text();
    return parseWebIndexHtml(
      html,
      endpoint,
      defaultAuthor,
      defaultContentType,
      provenance,
      maxItems,
      includePrefixes,
      excludePrefixes
    );
  } catch {
    // Gracefully handle network/timeout errors on index pages without crashing the pipeline
    return [];
  }
}
