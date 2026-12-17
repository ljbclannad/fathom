import { XMLParser } from 'fast-xml-parser';
import type { FeedProbeResult, SourceItem, WorkerEnv } from '../types';
import { canonicalizeUrl, type CollectedSignal } from './github';

export interface ParsedFeed {
  title: string;
  feedType: 'rss' | 'atom';
  items: CollectedSignal[];
}

export interface ParsedOpmlFeed {
  name: string;
  xmlUrl: string;
  packCode: string;
}

export interface PackMetadata {
  code: string;
  name: string;
  subtitle: string;
}

export const PACK_CATALOG: readonly PackMetadata[] = [
  {
    code: 'ai_agent',
    name: 'AI Agent / Skill / Harness',
    subtitle: 'Portable SKILL.md modules, MCP servers, coding agents, and execution harnesses.',
  },
  {
    code: 'ai_engineering',
    name: 'AI Engineering',
    subtitle: 'Production LLM engineering blogs, evals, context budgets, and high-signal HN threads.',
  },
  {
    code: 'oss_design',
    name: 'Show HN & OSS Design',
    subtitle: 'Crafted developer tools, Show HN launches, and fast-growing open-source architectures.',
  },
];

const COMMON_FEED_PATHS = ['/feed', '/rss', '/rss.xml', '/atom.xml', '/index.xml'];
const FEED_MIME_TYPES = new Set(['application/rss+xml', 'application/atom+xml']);
const MAX_PREVIEW_ITEMS = 3;
const MAX_REDIRECTS = 3;
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const USER_AGENT = 'FathomRadar/0.2 (+https://radar.manbangbang.com)';

export const SHORT_CONTENT_THRESHOLD = 320;
export const MAX_ENRICHMENTS_PER_FEED = 5;
export const MAX_ENRICHED_CONTENT_CHARS = 6_000;
const ENRICH_TIMEOUT_MS = 5_500;
const MAX_ENRICH_HTML_BYTES = 512 * 1024;
const HTML_TAG_DETECT_REGEX = /<[a-zA-Z][a-zA-Z0-9-]*(?:\s(?:[^>"']|"[^"]*"|'[^']*')*)?\/?>/;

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

function removeHtmlTagsQuoteAware(input: string, replacement = ' '): string {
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
    if (input.startsWith('<!--', lt)) {
      const commentEnd = input.indexOf('-->', lt + 4);
      if (commentEnd !== -1) {
        out += replacement;
        i = commentEnd + 3;
        continue;
      }
    }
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

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  trimValues: true,
  parseTagValue: false,
  parseAttributeValue: false,
  removeNSPrefix: true,
  processEntities: {
    enabled: true,
    // Full-text engineering blogs (e.g., Simon Willison, Lil'Log, Chip Huyen)
    // frequently contain >1,000 standard XML entities (&lt;, &gt;, &quot;, &#39;, &amp;)
    // inside HTML-escaped descriptions/summaries. Keep strict DOCTYPE expansion caps
    // (maxEntitySize, maxExpansionDepth, maxExpandedLength) while raising the total
    // entity replacement count so legitimate large RSS/Atom feeds parse reliably.
    maxTotalExpansions: 200_000,
    maxEntitySize: 10_000,
    maxExpansionDepth: 10,
    maxExpandedLength: 100_000,
  },
});

function asArray<T>(val: T | T[] | null | undefined): T[] {
  if (val == null) return [];
  return Array.isArray(val) ? val : [val];
}

function asRecord(val: unknown): Record<string, unknown> | null {
  return val && typeof val === 'object' && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : null;
}

function extractText(val: unknown): string {
  if (val == null) return '';
  if (typeof val === 'string') return val.trim();
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  if (Array.isArray(val)) {
    for (const item of val) {
      const text = extractText(item);
      if (text) return text;
    }
    return '';
  }
  const rec = asRecord(val);
  if (!rec) return '';
  if (typeof rec['#text'] === 'string') return rec['#text'].trim();
  if (typeof rec.__cdata === 'string') return rec.__cdata.trim();
  for (const [k, v] of Object.entries(rec)) {
    if (!k.startsWith('@_')) {
      const text = extractText(v);
      if (text) return text;
    }
  }
  return '';
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    });
}

export function stripHtmlTags(html: string | null | undefined): string {
  if (!html) return '';
  const withoutScripts = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<script\b(?:[^>"']|"[^"]*"|'[^']*')*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b(?:[^>"']|"[^"]*"|'[^']*')*>[\s\S]*?<\/style>/gi, ' ');
  const withoutTags = removeHtmlTagsQuoteAware(withoutScripts, ' ');
  return decodeHtmlEntities(withoutTags).replace(/\s+/g, ' ').trim();
}

function parseDateIso(raw: string): string {
  if (!raw || !raw.trim()) return new Date().toISOString();
  const ms = Date.parse(raw.trim());
  if (!Number.isNaN(ms)) {
    return new Date(ms).toISOString();
  }
  return new Date().toISOString();
}

function truncateText(value: string, max: number): string {
  if (!value) return '';
  return value.length <= max ? value : `${value.slice(0, max - 1)}…`;
}

function parseIntConfig(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number.parseInt(value.trim(), 10);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function firstNonBlank(...values: Array<string | null | undefined>): string {
  for (const v of values) {
    if (v && v.trim()) return v.trim();
  }
  return '';
}

function stripBom(xml: string): string {
  return xml.startsWith('\uFEFF') ? xml.slice(1) : xml;
}

function findRootCaseInsensitive(
  parsed: Record<string, unknown>,
  names: string[]
): { key: string; value: Record<string, unknown> } | null {
  const lowerTargets = new Set(names.map((n) => n.toLowerCase()));
  for (const [key, val] of Object.entries(parsed)) {
    if (lowerTargets.has(key.toLowerCase())) {
      const rec = asRecord(val);
      if (rec) return { key: key.toLowerCase(), value: rec };
    }
  }
  return null;
}

function getFieldCI(obj: Record<string, unknown>, name: string): unknown {
  if (name in obj) return obj[name];
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(obj)) {
    if (k.toLowerCase() === lower) return v;
  }
  return undefined;
}

function extractAtomLink(entry: Record<string, unknown>): string {
  const links = asArray(getFieldCI(entry, 'link'));
  let fallback = '';
  for (const linkNode of links) {
    if (typeof linkNode === 'string' && linkNode.trim()) {
      if (!fallback) fallback = linkNode.trim();
      continue;
    }
    const rec = asRecord(linkNode);
    if (!rec) continue;
    const href = extractText(getFieldCI(rec, '@_href'));
    const rel = extractText(getFieldCI(rec, '@_rel')).toLowerCase();
    if (href) {
      if (!rel || rel === 'alternate') {
        return href;
      }
      if (!fallback) fallback = href;
    }
  }
  return fallback;
}

function extractAtomAuthor(entry: Record<string, unknown>): string {
  const authors = asArray(getFieldCI(entry, 'author'));
  for (const a of authors) {
    if (typeof a === 'string' && a.trim()) return a.trim();
    const rec = asRecord(a);
    if (!rec) continue;
    const name = extractText(getFieldCI(rec, 'name'));
    if (name) return name;
  }
  return '';
}

function extractRssLink(item: Record<string, unknown>): string {
  const linkVal = getFieldCI(item, 'link');
  if (typeof linkVal === 'string' && linkVal.trim()) return linkVal.trim();
  const links = asArray(linkVal);
  for (const l of links) {
    if (typeof l === 'string' && l.trim()) return l.trim();
    const rec = asRecord(l);
    if (!rec) continue;
    const href = extractText(getFieldCI(rec, '@_href')) || extractText(rec);
    if (href) return href;
  }
  const guid = extractText(getFieldCI(item, 'guid'));
  if (/^https?:\/\//i.test(guid)) return guid;
  return '';
}

function parseRssItems(
  root: Record<string, unknown>,
  defaultAuthor: string,
  defaultContentType: string,
  provenance: string,
  maxItems: number
): CollectedSignal[] {
  const channel = asRecord(getFieldCI(root, 'channel'));
  const rawItems = asArray(
    channel ? getFieldCI(channel, 'item') : getFieldCI(root, 'item')
  );

  const results: CollectedSignal[] = [];
  for (const raw of rawItems) {
    if (results.length >= maxItems) break;
    const item = asRecord(raw);
    if (!item) continue;

    const title = stripHtmlTags(extractText(getFieldCI(item, 'title')));
    const link = extractRssLink(item);
    if (!title || !link) continue;

    const author = firstNonBlank(
      extractText(getFieldCI(item, 'creator')),
      extractText(getFieldCI(item, 'author')),
      defaultAuthor
    );
    const description = extractText(getFieldCI(item, 'description'));
    const encoded = extractText(getFieldCI(item, 'encoded'));
    const rawHtml = encoded || description;
    const plainSummary = stripHtmlTags(description || rawHtml);
    const plainContent = stripHtmlTags(rawHtml);

    const publishedAt = parseDateIso(
      firstNonBlank(
        extractText(getFieldCI(item, 'pubDate')),
        extractText(getFieldCI(item, 'date')),
        extractText(getFieldCI(item, 'published'))
      )
    );

    results.push({
      canonicalUrl: canonicalizeUrl(link),
      contentType: defaultContentType,
      provenance,
      title,
      author,
      rawSummary: truncateText(plainSummary, 400),
      rawContent: truncateText(plainContent, 20_000),
      metadata: {
        feed_format: 'rss',
        source_name: defaultAuthor,
      },
      publishedAt,
    });
  }
  return results;
}

function parseAtomItems(
  root: Record<string, unknown>,
  defaultAuthor: string,
  defaultContentType: string,
  provenance: string,
  maxItems: number,
  sourceName = defaultAuthor
): CollectedSignal[] {
  const entries = asArray(getFieldCI(root, 'entry'));
  const results: CollectedSignal[] = [];

  for (const raw of entries) {
    if (results.length >= maxItems) break;
    const entry = asRecord(raw);
    if (!entry) continue;

    const title = stripHtmlTags(extractText(getFieldCI(entry, 'title')));
    const link = extractAtomLink(entry);
    if (!title || !link) continue;

    const author = firstNonBlank(extractAtomAuthor(entry), defaultAuthor);
    const summary = extractText(getFieldCI(entry, 'summary'));
    const content = extractText(getFieldCI(entry, 'content'));
    const rawBody = content || summary;
    const plainSummary = stripHtmlTags(summary || rawBody);
    const plainContent = stripHtmlTags(rawBody);

    const publishedAt = parseDateIso(
      firstNonBlank(
        extractText(getFieldCI(entry, 'published')),
        extractText(getFieldCI(entry, 'updated'))
      )
    );

    results.push({
      canonicalUrl: canonicalizeUrl(link),
      contentType: defaultContentType,
      provenance,
      title,
      author,
      rawSummary: truncateText(plainSummary, 400),
      rawContent: truncateText(plainContent, 20_000),
      metadata: {
        feed_format: 'atom',
        source_name: sourceName,
      },
      publishedAt,
    });
  }
  return results;
}

export function parseFeedMetadataAndItems(
  xml: string,
  defaultAuthor = 'RSS Feed',
  defaultContentType = 'article',
  provenance = 'engineering_blog',
  maxItems = 8
): ParsedFeed | null {
  if (!xml || !xml.trim()) return null;
  const trimmed = stripBom(xml).trim();
  if (!trimmed.startsWith('<')) return null;

  try {
    const parsed = xmlParser.parse(trimmed) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return null;

    const atomRoot = findRootCaseInsensitive(parsed, ['feed']);
    if (atomRoot) {
      const feedTitle = stripHtmlTags(extractText(getFieldCI(atomRoot.value, 'title')));
      const feedAuthor = extractAtomAuthor(atomRoot.value);
      const effectiveSourceName = feedTitle || defaultAuthor;
      const effectiveAuthor = firstNonBlank(feedAuthor, feedTitle, defaultAuthor);
      const items = parseAtomItems(
        atomRoot.value,
        effectiveAuthor,
        defaultContentType,
        provenance,
        maxItems,
        effectiveSourceName
      );
      return { title: feedTitle, feedType: 'atom', items };
    }

    const rssRoot = findRootCaseInsensitive(parsed, ['rss', 'rdf']);
    if (rssRoot) {
      const channel = asRecord(getFieldCI(rssRoot.value, 'channel'));
      const feedTitle = stripHtmlTags(
        extractText(channel ? getFieldCI(channel, 'title') : getFieldCI(rssRoot.value, 'title'))
      );
      const effectiveAuthor = feedTitle || defaultAuthor;
      const items = parseRssItems(
        rssRoot.value,
        effectiveAuthor,
        defaultContentType,
        provenance,
        maxItems
      );
      return { title: feedTitle, feedType: 'rss', items };
    }

    return null;
  } catch {
    return null;
  }
}

export function parseFeedXml(
  xml: string,
  defaultAuthor = 'RSS Feed',
  defaultContentType = 'article',
  provenance = 'engineering_blog',
  maxItems = 8
): CollectedSignal[] {
  if (!xml || !xml.trim()) return [];
  const parsed = parseFeedMetadataAndItems(
    xml,
    defaultAuthor,
    defaultContentType,
    provenance,
    maxItems
  );
  if (!parsed) {
    throw new Error('Failed to parse RSS/Atom XML feed');
  }
  return parsed.items;
}

export type ArticleHtmlFetcher = (url: string) => Promise<string | null>;

function extractMetaDescriptionsFromHtml(html: string): string {
  let desc = '';
  let ogDesc = '';
  const metaRegex = /<meta\b[^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = metaRegex.exec(html)) !== null) {
    const attrs = parseHtmlTagAttributes(match[0]);
    const name = (attrs.name ?? '').toLowerCase();
    const property = (attrs.property ?? '').toLowerCase();
    const content = (attrs.content ?? '').replace(/\s+/g, ' ').trim();
    if (!content) continue;
    if (name === 'description' && !desc) {
      desc = content;
    } else if ((property === 'og:description' || name === 'og:description') && !ogDesc) {
      ogDesc = content;
    }
  }
  if (!desc) return ogDesc;
  if (!ogDesc) return desc;
  if (ogDesc.toLowerCase().includes(desc.toLowerCase())) return ogDesc;
  if (desc.toLowerCase().includes(ogDesc.toLowerCase())) return desc;
  return `${desc} ${ogDesc}`;
}

function stripNoisyHtmlBlocks(html: string): string {
  let cleaned = html.replace(/<!--[\s\S]*?-->/g, ' ');
  const noisyBlockRegex =
    /<(script|style|noscript|nav|header|footer|svg|template)\b(?:[^>"']|"[^"]*"|'[^']*')*>[\s\S]*?<\/\1>/gi;
  for (let pass = 0; pass < 3; pass++) {
    const next = cleaned.replace(noisyBlockRegex, ' ');
    if (next === cleaned) break;
    cleaned = next;
  }
  return cleaned;
}

function longestTagBlockText(html: string, tagName: 'article' | 'main'): string {
  const regex = new RegExp(
    `<${tagName}\\b(?:[^>"']|"[^"]*"|'[^']*')*>([\\s\\S]*?)<\\/${tagName}>`,
    'gi'
  );
  let best = '';
  let match: RegExpExecArray | null;
  while ((match = regex.exec(html)) !== null) {
    const text = stripHtmlTags(match[1]);
    if (text.length > best.length) {
      best = text;
    }
  }
  return best;
}

function extractParagraphsText(html: string): string {
  const regex = /<p\b(?:[^>"']|"[^"]*"|'[^']*')*>([\s\S]*?)<\/p>/gi;
  const parts: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(html)) !== null) {
    const text = stripHtmlTags(match[1]);
    if (text) parts.push(text);
  }
  return parts.join(' ');
}

export function extractArticleTextFromHtml(html: string | null | undefined): string {
  if (!html || !html.trim()) return '';
  if (!HTML_TAG_DETECT_REGEX.test(html)) return '';

  try {
    const metaDescription = extractMetaDescriptionsFromHtml(html);
    const cleanedHtml = stripNoisyHtmlBlocks(html);

    const articleText = longestTagBlockText(cleanedHtml, 'article');
    const mainText = longestTagBlockText(cleanedHtml, 'main');

    let selected = '';
    if (articleText.length >= 120) {
      selected = articleText;
    } else if (mainText.length > articleText.length) {
      selected = mainText;
    } else if (articleText.length > 0) {
      selected = articleText;
    } else {
      const paragraphText = extractParagraphsText(cleanedHtml);
      const pieces: string[] = [];
      if (
        metaDescription &&
        !paragraphText.toLowerCase().includes(metaDescription.toLowerCase())
      ) {
        pieces.push(metaDescription);
      }
      if (paragraphText) {
        pieces.push(paragraphText);
      }
      selected = pieces.join(' ');
    }

    const normalized = selected.replace(/\s+/g, ' ').trim();
    if (!normalized) return '';
    return truncateText(normalized, MAX_ENRICHED_CONTENT_CHARS);
  } catch {
    return '';
  }
}

async function defaultArticleHtmlFetcher(rawUrl: string): Promise<string | null> {
  try {
    const safeUrl = validateSafeHttpUrl(rawUrl);
    const response = await fetch(safeUrl.toString(), {
      redirect: 'follow',
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'text/html, application/xhtml+xml;q=0.9, */*;q=0.5',
      },
      signal: AbortSignal.timeout(ENRICH_TIMEOUT_MS),
    });

    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      return null;
    }

    const rawContentType = (response.headers.get('content-type') ?? '').toLowerCase();
    const mediaType = rawContentType.split(';')[0].trim();
    if (mediaType && mediaType !== 'text/html' && mediaType !== 'application/xhtml+xml') {
      await response.body?.cancel().catch(() => {});
      return null;
    }

    return await readLimitedText(response, MAX_ENRICH_HTML_BYTES);
  } catch {
    return null;
  }
}

function isValidHttpLink(rawUrl: string): boolean {
  if (!rawUrl || !rawUrl.trim()) return false;
  try {
    const parsed = new URL(rawUrl.trim());
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

export async function enrichShortSignals(
  signals: CollectedSignal[],
  fetcher: ArticleHtmlFetcher = defaultArticleHtmlFetcher
): Promise<CollectedSignal[]> {
  if (!signals || signals.length === 0) return [];

  const candidateIndices: number[] = [];
  for (let i = 0; i < signals.length; i++) {
    if (candidateIndices.length >= MAX_ENRICHMENTS_PER_FEED) break;
    const item = signals[i];
    const existingLen = (item.rawContent ?? '').length;
    if (existingLen < SHORT_CONTENT_THRESHOLD && isValidHttpLink(item.canonicalUrl)) {
      candidateIndices.push(i);
    }
  }

  if (candidateIndices.length === 0) {
    return signals;
  }

  const enriched = signals.slice();
  await Promise.all(
    candidateIndices.map(async (idx) => {
      const item = signals[idx];
      const existingContent = item.rawContent ?? '';
      try {
        const html = await fetcher(item.canonicalUrl);
        if (!html) return;
        const extracted = extractArticleTextFromHtml(html);
        if (extracted.length > existingContent.length) {
          const preservedSummary =
            item.rawSummary && item.rawSummary.trim()
              ? item.rawSummary
              : truncateText(extracted, 400);
          enriched[idx] = {
            ...item,
            rawSummary: preservedSummary,
            rawContent: extracted,
            metadata: {
              ...item.metadata,
              content_enriched: true,
            },
          };
        }
      } catch {
        // Best-effort enrichment must never fail feed collection.
      }
    })
  );

  return enriched;
}

export async function collectRss(
  source: SourceItem,
  _env?: Partial<WorkerEnv>,
  options?: { enrichShort?: boolean }
): Promise<CollectedSignal[]> {
  const cfg = source.configJson ?? {};
  const maxItems = Math.max(parseIntConfig(cfg.maxItems, 8), 1);
  const defaultContentType = String(cfg.defaultContentType ?? 'article');
  const provenance = String(cfg.provenance ?? 'engineering_blog');

  const response = await fetch(source.endpoint, {
    headers: {
      'User-Agent': USER_AGENT,
      Accept:
        'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
    },
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) {
    throw new Error(`RSS fetch failed with HTTP ${response.status} for ${source.endpoint}`);
  }
  const xml = await response.text();
  const parsed = parseFeedXml(xml, source.name, defaultContentType, provenance, maxItems);
  if (options?.enrichShort === false) {
    return parsed;
  }
  return enrichShortSignals(parsed);
}

function isBlockedIpv4(host: string): boolean {
  const parts = host.split('.');
  if (parts.length !== 4) return false;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [b0, b1] = nums;
  if (b0 === 0 || b0 === 10 || b0 === 127) return true;
  if (b0 === 100 && b1 >= 64 && b1 <= 127) return true;
  if (b0 === 169 && b1 === 254) return true;
  if (b0 === 172 && b1 >= 16 && b1 <= 31) return true;
  if (b0 === 192 && b1 === 168) return true;
  return false;
}

function isBlockedIpv6(host: string): boolean {
  const cleaned = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (cleaned === '::1' || cleaned === '::' || cleaned === '0:0:0:0:0:0:0:1') return true;
  if (cleaned.startsWith('fc') || cleaned.startsWith('fd')) return true;
  if (cleaned.startsWith('fe8') || cleaned.startsWith('fe9') || cleaned.startsWith('fea') || cleaned.startsWith('feb')) {
    return true;
  }
  if (cleaned.startsWith('::ffff:')) {
    return isBlockedIpv4(cleaned.slice('::ffff:'.length));
  }
  return false;
}

export function validateSafeHttpUrl(rawUrl: string): URL {
  if (!rawUrl || !rawUrl.trim()) {
    throw new Error('URL must not be blank');
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error(`Invalid URL format: ${rawUrl}`);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http and https URLs are allowed');
  }

  const host = parsed.hostname.toLowerCase();
  if (!host) {
    throw new Error('URL must contain a valid host');
  }

  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    isBlockedIpv4(host) ||
    isBlockedIpv6(host)
  ) {
    throw new Error(`Local or private hostnames are not allowed: ${parsed.hostname}`);
  }

  return parsed;
}

function parseHtmlTagAttributes(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRegex = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  let match: RegExpExecArray | null;
  while ((match = attrRegex.exec(tag)) !== null) {
    const key = match[1].toLowerCase();
    const val = match[2] ?? match[3] ?? match[4] ?? '';
    attrs[key] = decodeHtmlEntities(val).trim();
  }
  return attrs;
}

export function discoverFeedLinks(html: string, baseUrl: string): string[] {
  if (!html || !html.trim()) return [];
  const results: string[] = [];
  const seen = new Set<string>();
  const linkRegex = /<link\b[^>]*>/gi;
  let match: RegExpExecArray | null;

  while ((match = linkRegex.exec(html)) !== null) {
    const attrs = parseHtmlTagAttributes(match[0]);
    const relTokens = (attrs.rel ?? '')
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    if (!relTokens.includes('alternate')) continue;

    const rawType = (attrs.type ?? '').toLowerCase();
    const mimeType = rawType.split(';')[0].trim();
    if (!FEED_MIME_TYPES.has(mimeType)) continue;

    const rawHref = attrs.href ?? '';
    if (!rawHref) continue;

    try {
      const resolved = new URL(rawHref, baseUrl);
      if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') continue;
      const hrefStr = resolved.toString();
      if (!seen.has(hrefStr)) {
        seen.add(hrefStr);
        results.push(hrefStr);
      }
    } catch {
      // ignore invalid href
    }
  }
  return results;
}

export interface FetchedProbeDocument {
  finalUrl: string;
  contentType: string;
  body: string;
}

export type ProbeFetcher = (url: string) => Promise<FetchedProbeDocument | null>;

async function readLimitedText(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) {
    return (await response.text()).slice(0, maxBytes);
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      const remaining = maxBytes - total;
      if (value.byteLength <= remaining) {
        chunks.push(value);
        total += value.byteLength;
      } else {
        chunks.push(value.subarray(0, remaining));
        total += remaining;
        break;
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8', { fatal: false, ignoreBOM: false }).decode(merged);
}

async function defaultProbeFetcher(initialUrl: string): Promise<FetchedProbeDocument | null> {
  let current = validateSafeHttpUrl(initialUrl);

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    try {
      const response = await fetch(current.toString(), {
        redirect: 'manual',
        headers: {
          'User-Agent': USER_AGENT,
          Accept:
            'application/rss+xml, application/atom+xml, application/xml, text/xml, text/html;q=0.9, */*;q=0.8',
        },
        signal: AbortSignal.timeout(10_000),
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location')?.trim();
        await response.body?.cancel().catch(() => {});
        if (!location) return null;
        current = validateSafeHttpUrl(new URL(location, current).toString());
        continue;
      }

      if (response.status < 200 || response.status >= 300) {
        await response.body?.cancel().catch(() => {});
        return null;
      }

      const body = await readLimitedText(response, MAX_BODY_BYTES);
      const contentType = response.headers.get('content-type') ?? '';
      return { finalUrl: current.toString(), contentType, body };
    } catch {
      return null;
    }
  }
  return null;
}

function tryBuildProbeResult(
  inputUrl: string,
  feedUrl: string,
  body: string
): FeedProbeResult | null {
  if (!body || !body.trim()) return null;
  let hostFallback = 'RSS Feed';
  try {
    hostFallback = new URL(feedUrl).hostname || 'RSS Feed';
  } catch {
    // ignore
  }
  const parsed = parseFeedMetadataAndItems(
    body,
    hostFallback,
    'article',
    'engineering_blog',
    MAX_PREVIEW_ITEMS
  );
  if (!parsed) return null;

  return {
    inputUrl,
    feedUrl,
    title: parsed.title?.trim() || hostFallback,
    feedType: parsed.feedType,
    previewItems: parsed.items.slice(0, MAX_PREVIEW_ITEMS).map((item) => ({
      title: item.title,
      url: item.canonicalUrl,
      publishedAt: item.publishedAt,
    })),
  };
}

export async function probeRssFeed(
  inputUrl: string,
  fetcher: ProbeFetcher = defaultProbeFetcher
): Promise<FeedProbeResult> {
  const safeInput = validateSafeHttpUrl(inputUrl);
  const inputStr = safeInput.toString();
  const triedUrls = new Set<string>([inputStr]);

  const initialDoc = await fetcher(inputStr);
  if (initialDoc) {
    triedUrls.add(initialDoc.finalUrl);
    const direct = tryBuildProbeResult(inputStr, initialDoc.finalUrl, initialDoc.body);
    if (direct) return direct;

    const discovered = discoverFeedLinks(initialDoc.body, initialDoc.finalUrl);
    for (const candidate of discovered) {
      if (triedUrls.has(candidate)) continue;
      triedUrls.add(candidate);
      try {
        validateSafeHttpUrl(candidate);
        const doc = await fetcher(candidate);
        if (!doc) continue;
        const result = tryBuildProbeResult(inputStr, doc.finalUrl, doc.body);
        if (result) return result;
      } catch {
        // skip blocked or failed candidate
      }
    }
  }

  const baseForFallback = initialDoc?.finalUrl ?? inputStr;
  for (const path of COMMON_FEED_PATHS) {
    let candidate: string;
    try {
      candidate = new URL(path, baseForFallback).toString();
    } catch {
      continue;
    }
    if (triedUrls.has(candidate)) continue;
    triedUrls.add(candidate);
    try {
      validateSafeHttpUrl(candidate);
      const doc = await fetcher(candidate);
      if (!doc) continue;
      const result = tryBuildProbeResult(inputStr, doc.finalUrl, doc.body);
      if (result) return result;
    } catch {
      // skip candidate
    }
  }

  throw new Error(`No valid RSS 2.0 or Atom feed discovered at: ${inputStr}`);
}

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function resolveKnownPack(...candidates: Array<string | null | undefined>): string | null {
  for (const candidate of candidates) {
    if (!candidate || !candidate.trim()) continue;
    const trimmed = candidate.trim().toLowerCase();
    for (const pack of PACK_CATALOG) {
      if (pack.code.toLowerCase() === trimmed || pack.name.toLowerCase() === trimmed) {
        return pack.code;
      }
    }
  }
  return null;
}

export function exportOpml(sources: SourceItem[]): string {
  const grouped = new Map<string, SourceItem[]>();
  for (const source of sources) {
    if (!source || !source.endpoint || !source.endpoint.trim()) continue;
    const packCode = source.packCode?.trim() || 'ai_engineering';
    const list = grouped.get(packCode) ?? [];
    list.push(source);
    grouped.set(packCode, list);
  }

  const nowRfc = new Date().toUTCString();
  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<opml version="2.0">',
    '  <head>',
    '    <title>Fathom RSS Subscriptions</title>',
    `    <dateCreated>${escapeXmlAttr(nowRfc)}</dateCreated>`,
    '  </head>',
    '  <body>',
  ];

  for (const [packCode, packSources] of grouped.entries()) {
    const packMeta = PACK_CATALOG.find((p) => p.code === packCode);
    const displayTitle = packMeta?.name ?? packCode;
    lines.push(
      `    <outline text="${escapeXmlAttr(packCode)}" title="${escapeXmlAttr(
        displayTitle
      )}" category="${escapeXmlAttr(packCode)}">`
    );
    for (const source of packSources) {
      const endpoint = source.endpoint.trim();
      const name = source.name?.trim() || endpoint;
      lines.push(
        `      <outline type="rss" text="${escapeXmlAttr(name)}" title="${escapeXmlAttr(
          name
        )}" xmlUrl="${escapeXmlAttr(endpoint)}" />`
      );
    }
    lines.push('    </outline>');
  }

  lines.push('  </body>', '</opml>');
  return `${lines.join('\n')}\n`;
}

function collectOpmlOutlines(
  node: unknown,
  inheritedPack: string | null,
  fallbackPack: string,
  out: ParsedOpmlFeed[]
): void {
  const outlines = asArray(node);
  for (const raw of outlines) {
    const el = asRecord(raw);
    if (!el) continue;

    const xmlUrl = extractText(getFieldCI(el, '@_xmlUrl'));
    const text = extractText(getFieldCI(el, '@_text'));
    const title = extractText(getFieldCI(el, '@_title'));
    const category = extractText(getFieldCI(el, '@_category'));

    const detectedPack = resolveKnownPack(category, text, title);
    const effectivePack = detectedPack ?? inheritedPack;

    if (xmlUrl) {
      let hostFallback = xmlUrl;
      try {
        hostFallback = new URL(xmlUrl).hostname || xmlUrl;
      } catch {
        // keep xmlUrl
      }
      const feedName = title || text || hostFallback;
      out.push({
        name: feedName.trim(),
        xmlUrl: xmlUrl.trim(),
        packCode: effectivePack ?? fallbackPack,
      });
    }

    const nested = getFieldCI(el, 'outline');
    if (nested) {
      collectOpmlOutlines(nested, effectivePack, fallbackPack, out);
    }
  }
}

export function parseOpml(opmlXml: string, defaultPackCode = 'ai_engineering'): ParsedOpmlFeed[] {
  if (!opmlXml || !opmlXml.trim()) {
    throw new Error('OPML XML content must not be blank');
  }
  const cleaned = stripBom(opmlXml).trim();
  if (/<!(?:DOCTYPE|ENTITY)\b/i.test(cleaned)) {
    throw new Error('Invalid or unsafe OPML XML: DOCTYPE and ENTITY declarations are not allowed');
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = xmlParser.parse(cleaned) as Record<string, unknown>;
  } catch (err) {
    throw new Error(
      `Invalid or unsafe OPML XML: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  const opmlRoot = findRootCaseInsensitive(parsed, ['opml']);
  if (!opmlRoot) {
    throw new Error('Invalid OPML document: root element must be <opml>');
  }

  const body = asRecord(getFieldCI(opmlRoot.value, 'body'));
  if (!body) {
    return [];
  }

  const fallbackPack = defaultPackCode?.trim() || 'ai_engineering';
  const feeds: ParsedOpmlFeed[] = [];
  collectOpmlOutlines(getFieldCI(body, 'outline'), null, fallbackPack, feeds);
  return feeds;
}
