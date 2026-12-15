import type { ItemCard, ItemDetail, WeeklyTopResponse } from '../types';
import type { Locale } from './i18n';
import { getPackLabel } from './packs';
import {
  extractDisplayDomain,
  formatCompactNumber,
  formatShortSourceName,
  getLocalizedHighlights,
  getLocalizedSummary,
  getLocalizedTitle,
  getSecondaryTitle,
  getSemanticCategory,
  type SemanticCategoryKey,
} from './signals';

export type PosterTheme = 'light' | 'dark';

export interface PosterRenderOptions {
  lang: Locale;
  theme: PosterTheme;
}

const POSTER_WIDTH = 1080;
const PUBLIC_SITE_HOST = 'radar.manbangbang.com';
const PUBLIC_SITE_URL = `https://${PUBLIC_SITE_HOST}`;
const GITHUB_REPO_LABEL = 'GitHub: ljbclannad/fathom';

const SANS_FONT =
  '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", "Inter", "Helvetica Neue", Arial, sans-serif';
const MONO_FONT =
  'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Monaco, Consolas, "Liberation Mono", monospace';

interface Palette {
  outerBg: string;
  cardBg: string;
  cardBorder: string;
  cardShadow: string;
  divider: string;
  ink: string;
  inkSecondary: string;
  inkMuted: string;
  inkFaint: string;
  surfaceSoft: string;
  surfaceSoftBorder: string;
  mascotBg: string;
  mascotBorder: string;
  rankTopBg: string;
  rankTopText: string;
  rankOtherBg: string;
  rankOtherBorder: string;
  rankOtherText: string;
  datePillBg: string;
  datePillBorder: string;
  datePillText: string;
  accentEmerald: string;
  accentAmber: string;
  scoreHighBg: string;
  scoreHighBorder: string;
  scoreHighText: string;
  scoreMidBg: string;
  scoreMidBorder: string;
  scoreMidText: string;
  scoreLowBg: string;
  scoreLowBorder: string;
  scoreLowText: string;
  progressTrack: string;
  footerBg: string;
  footerTopBorder: string;
  footerAccent: string;
  footerSub: string;
  footerRepoBg: string;
  footerRepoBorder: string;
  footerRepoText: string;
}

const PALETTES: Record<PosterTheme, Palette> = {
  light: {
    outerBg: '#F4F4F5',
    cardBg: '#FFFFFF',
    cardBorder: '#E4E4E7',
    cardShadow: 'rgba(9, 9, 11, 0.06)',
    divider: '#EEEEF0',
    ink: '#09090B',
    inkSecondary: '#3F3F46',
    inkMuted: '#71717A',
    inkFaint: '#A1A1AA',
    surfaceSoft: '#FAFAFB',
    surfaceSoftBorder: '#E4E4E7',
    mascotBg: '#F4F4F5',
    mascotBorder: '#E4E4E7',
    rankTopBg: '#10B981',
    rankTopText: '#FFFFFF',
    rankOtherBg: '#F4F4F5',
    rankOtherBorder: '#E4E4E7',
    rankOtherText: '#52525B',
    datePillBg: '#ECFDF5',
    datePillBorder: '#A7F3D0',
    datePillText: '#047857',
    accentEmerald: '#10B981',
    accentAmber: '#F59E0B',
    scoreHighBg: '#ECFDF5',
    scoreHighBorder: '#A7F3D0',
    scoreHighText: '#047857',
    scoreMidBg: '#FFFBEB',
    scoreMidBorder: '#FDE68A',
    scoreMidText: '#B45309',
    scoreLowBg: '#F4F4F5',
    scoreLowBorder: '#E4E4E7',
    scoreLowText: '#52525B',
    progressTrack: '#E4E4E7',
    footerBg: '#18181B',
    footerTopBorder: '#27272A',
    footerAccent: '#34D399',
    footerSub: '#D4D4D8',
    footerRepoBg: '#27272A',
    footerRepoBorder: '#3F3F46',
    footerRepoText: '#E4E4E7',
  },
  dark: {
    outerBg: '#09090B',
    cardBg: '#111114',
    cardBorder: '#27272A',
    cardShadow: 'rgba(0, 0, 0, 0.45)',
    divider: '#222227',
    ink: '#FAFAFA',
    inkSecondary: '#D4D4D8',
    inkMuted: '#A1A1AA',
    inkFaint: '#71717A',
    surfaceSoft: '#18181D',
    surfaceSoftBorder: '#2A2A31',
    mascotBg: '#18181B',
    mascotBorder: '#27272A',
    rankTopBg: '#10B981',
    rankTopText: '#FFFFFF',
    rankOtherBg: '#1F1F24',
    rankOtherBorder: '#32323A',
    rankOtherText: '#A1A1AA',
    datePillBg: 'rgba(16, 185, 129, 0.14)',
    datePillBorder: 'rgba(52, 211, 153, 0.30)',
    datePillText: '#34D399',
    accentEmerald: '#34D399',
    accentAmber: '#FBBF24',
    scoreHighBg: 'rgba(16, 185, 129, 0.14)',
    scoreHighBorder: 'rgba(52, 211, 153, 0.28)',
    scoreHighText: '#34D399',
    scoreMidBg: 'rgba(245, 158, 11, 0.15)',
    scoreMidBorder: 'rgba(251, 191, 36, 0.30)',
    scoreMidText: '#FBBF24',
    scoreLowBg: '#27272A',
    scoreLowBorder: '#3F3F46',
    scoreLowText: '#A1A1AA',
    progressTrack: '#27272A',
    footerBg: '#0B0B0E',
    footerTopBorder: '#27272A',
    footerAccent: '#34D399',
    footerSub: '#A1A1AA',
    footerRepoBg: '#18181C',
    footerRepoBorder: '#2E2E35',
    footerRepoText: '#D4D4D8',
  },
};

const CATEGORY_COLORS: Record<
  PosterTheme,
  Record<SemanticCategoryKey, { bg: string; border: string; text: string }>
> = {
  light: {
    model_launch: { bg: '#F0F9FF', border: '#BAE6FD', text: '#0369A1' },
    mcp_ecosystem: { bg: '#EEF2FF', border: '#C7D2FE', text: '#4338CA' },
    cli_workspace: { bg: '#FFFBEB', border: '#FDE68A', text: '#B45309' },
    research_eval: { bg: '#F5F3FF', border: '#DDD6FE', text: '#6D28D9' },
    agent_framework: { bg: '#ECFDF5', border: '#A7F3D0', text: '#047857' },
    engineering: { bg: '#F4F4F5', border: '#E4E4E7', text: '#3F3F46' },
  },
  dark: {
    model_launch: {
      bg: 'rgba(14, 165, 233, 0.15)',
      border: 'rgba(56, 189, 248, 0.28)',
      text: '#7DD3FC',
    },
    mcp_ecosystem: {
      bg: 'rgba(99, 102, 241, 0.16)',
      border: 'rgba(129, 140, 248, 0.28)',
      text: '#A5B4FC',
    },
    cli_workspace: {
      bg: 'rgba(245, 158, 11, 0.16)',
      border: 'rgba(251, 191, 36, 0.28)',
      text: '#FCD34D',
    },
    research_eval: {
      bg: 'rgba(139, 92, 246, 0.16)',
      border: 'rgba(167, 139, 250, 0.28)',
      text: '#C4B5FD',
    },
    agent_framework: {
      bg: 'rgba(16, 185, 129, 0.16)',
      border: 'rgba(52, 211, 153, 0.28)',
      text: '#6EE7B7',
    },
    engineering: {
      bg: '#27272A',
      border: '#3F3F46',
      text: '#D4D4D8',
    },
  },
};

function makeFont(weight: number, sizePx: number, family: 'sans' | 'mono' = 'sans'): string {
  return `${weight} ${sizePx}px ${family === 'mono' ? MONO_FONT : SANS_FONT}`;
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number | [number, number, number, number],
): void {
  const [tl, tr, br, bl] = Array.isArray(radius) ? radius : [radius, radius, radius, radius];
  const rTL = Math.min(tl, width / 2, height / 2);
  const rTR = Math.min(tr, width / 2, height / 2);
  const rBR = Math.min(br, width / 2, height / 2);
  const rBL = Math.min(bl, width / 2, height / 2);

  ctx.beginPath();
  ctx.moveTo(x + rTL, y);
  ctx.lineTo(x + width - rTR, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + rTR);
  ctx.lineTo(x + width, y + height - rBR);
  ctx.quadraticCurveTo(x + width, y + height, x + width - rBR, y + height);
  ctx.lineTo(x + rBL, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - rBL);
  ctx.lineTo(x, y + rTL);
  ctx.quadraticCurveTo(x, y, x + rTL, y);
  ctx.closePath();
}

function fillAndStrokeRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number | [number, number, number, number],
  fill?: string,
  stroke?: string,
  lineWidth = 1,
): void {
  drawRoundedRectPath(ctx, x, y, width, height, radius);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  }
}

/**
 * Tokenize mixed CJK + English text so English words/identifiers stay intact
 * while CJK characters break cleanly at any character boundary.
 */
function tokenizeMixedText(text: string): string[] {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned) return [];
  const tokens: string[] = [];
  const re = /(\s+|[A-Za-z0-9]+(?:[._/:'+-][A-Za-z0-9]+)*|[\u4e00-\u9fff\u3400-\u4dbf]|.)/gu;
  let match: RegExpExecArray | null;
  while ((match = re.exec(cleaned)) !== null) {
    tokens.push(match[0]);
  }
  return tokens;
}

/**
 * Wraps mixed CJK + English text accurately via `ctx.measureText`, applying an
 * ellipsis (`…`) on the last line when truncated by `maxLines`.
 */
export function wrapMixedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines?: number,
): string[] {
  const tokens = tokenizeMixedText(text);
  if (tokens.length === 0) return [];

  const lines: string[] = [];
  let current = '';
  let overflowed = false;

  const pushLine = (line: string): boolean => {
    lines.push(line.trimEnd());
    if (typeof maxLines === 'number' && lines.length >= maxLines) {
      overflowed = true;
      return false;
    }
    return true;
  };

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (!current && /^\s+$/.test(token)) {
      continue;
    }

    const candidate = current + token;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
      continue;
    }

    if (current) {
      if (!pushLine(current)) {
        current = '';
        break;
      }
      current = '';
      if (/^\s+$/.test(token)) {
        continue;
      }
    }

    // Single token wider than maxWidth — split by character
    if (ctx.measureText(token).width > maxWidth) {
      let piece = '';
      for (const ch of Array.from(token)) {
        if (ctx.measureText(piece + ch).width <= maxWidth) {
          piece += ch;
        } else {
          if (piece && !pushLine(piece)) {
            piece = '';
            break;
          }
          piece = ch;
        }
      }
      if (overflowed) {
        current = '';
        break;
      }
      current = piece;
    } else {
      current = token;
    }
  }

  if (!overflowed && current.trim()) {
    lines.push(current.trimEnd());
  }

  if (overflowed && typeof maxLines === 'number' && lines.length > 0) {
    let last = lines[maxLines - 1].replace(/[，,、;；:：\s-]+$/, '');
    const ellipsis = '…';
    while (last.length > 0 && ctx.measureText(last + ellipsis).width > maxWidth) {
      last = Array.from(last).slice(0, -1).join('');
    }
    lines[maxLines - 1] = `${last.replace(/[，,、;；:：\s-]+$/, '')}${ellipsis}`;
    return lines.slice(0, maxLines);
  }

  return typeof maxLines === 'number' ? lines.slice(0, maxLines) : lines;
}

let cachedMascotImage: HTMLImageElement | null | undefined;
let mascotLoadPromise: Promise<HTMLImageElement | null> | null = null;

/**
 * Safely loads `/mascot/fathom-radar.png` with a strict timeout and fallback
 * so Canvas poster generation NEVER fails even when offline or blocked.
 */
function loadMascotImage(timeoutMs = 2500): Promise<HTMLImageElement | null> {
  if (cachedMascotImage !== undefined) {
    return Promise.resolve(cachedMascotImage);
  }
  if (mascotLoadPromise) {
    return mascotLoadPromise;
  }
  if (typeof window === 'undefined' || typeof Image === 'undefined') {
    return Promise.resolve(null);
  }

  mascotLoadPromise = new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    let settled = false;

    const finish = (result: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      cachedMascotImage = result;
      resolve(result);
    };

    const timer = window.setTimeout(() => finish(null), timeoutMs);

    img.onload = () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        finish(img);
      } else {
        finish(null);
      }
    };
    img.onerror = () => finish(null);
    img.src = '/mascot/fathom-radar.png';
  });

  return mascotLoadPromise;
}

function drawMascotBadge(
  ctx: CanvasRenderingContext2D,
  mascot: HTMLImageElement | null,
  x: number,
  y: number,
  size: number,
  palette: Palette,
): void {
  const radius = Math.round(size * 0.24);
  fillAndStrokeRoundedRect(ctx, x, y, size, size, radius, palette.mascotBg, palette.mascotBorder, 1.5);

  if (mascot) {
    ctx.save();
    drawRoundedRectPath(ctx, x + 4, y + 4, size - 8, size - 8, Math.max(4, radius - 3));
    ctx.clip();
    ctx.drawImage(mascot, x + 4, y + 4, size - 8, size - 8);
    ctx.restore();
    return;
  }

  // Crisp fallback vector Fathom radar glyph
  const cx = x + size / 2;
  const cy = y + size / 2;
  ctx.save();
  ctx.strokeStyle = palette.accentEmerald;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.3, 0, Math.PI * 2);
  ctx.stroke();

  ctx.globalAlpha = 0.55;
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.17, 0, Math.PI * 2);
  ctx.stroke();

  ctx.globalAlpha = 1;
  ctx.fillStyle = palette.accentEmerald;
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.08, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

export function formatDotDateRange(weekStart: string, weekEnd: string): string {
  const fmt = (iso: string) => {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${mm}.${dd}`;
  };
  const s = fmt(weekStart);
  const e = fmt(weekEnd);
  if (s && e) return `${s} – ${e}`;
  return s || e || '';
}

export function formatReadableDateRange(
  weekStart: string,
  weekEnd: string,
  lang: Locale,
): string {
  const fmt = (iso: string) => {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    if (lang === 'zh-CN') {
      return `${d.getMonth() + 1}月${d.getDate()}日`;
    }
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  };
  const s = fmt(weekStart);
  const e = fmt(weekEnd);
  if (s && e) return `${s} – ${e}`;
  return s || e || '';
}

function formatShortItemDate(iso: string | null | undefined, lang: Locale): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  if (lang === 'zh-CN') {
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${mm}.${dd}`;
  }
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function getScoreBadgeColors(score: number, palette: Palette) {
  if (score >= 75) {
    return {
      bg: palette.scoreHighBg,
      border: palette.scoreHighBorder,
      text: palette.scoreHighText,
      bar: palette.accentEmerald,
    };
  }
  if (score >= 55) {
    return {
      bg: palette.scoreMidBg,
      border: palette.scoreMidBorder,
      text: palette.scoreMidText,
      bar: palette.accentAmber,
    };
  }
  return {
    bg: palette.scoreLowBg,
    border: palette.scoreLowBorder,
    text: palette.scoreLowText,
    bar: palette.inkMuted,
  };
}

function buildItemMetaLine(item: ItemCard, lang: Locale): string {
  const parts: string[] = [];
  const source = formatShortSourceName(item.sourceName, lang);
  if (source) parts.push(source);

  const cat = getSemanticCategory(item, lang);
  if (cat?.label) parts.push(cat.label);

  const stars = typeof item.metadata?.stars === 'number' ? item.metadata.stars : null;
  const hnPoints = typeof item.metadata?.hn_points === 'number' ? item.metadata.hn_points : null;
  const hfUpvotes = typeof item.metadata?.upvotes === 'number' ? item.metadata.upvotes : null;

  if (stars !== null && stars > 0) {
    parts.push(`★ ${formatCompactNumber(stars)}`);
  } else if (hnPoints !== null && hnPoints > 0) {
    parts.push(lang === 'zh-CN' ? `▲ ${hnPoints} 分` : `▲ ${hnPoints} pts`);
  } else if (hfUpvotes !== null && hfUpvotes > 0) {
    parts.push(lang === 'zh-CN' ? `▲ ${hfUpvotes} 赞` : `▲ ${hfUpvotes} upvotes`);
  }

  if ((item.resonanceCount ?? 1) >= 2) {
    parts.push(
      lang === 'zh-CN' ? `${item.resonanceCount} 源共振` : `${item.resonanceCount} sources`,
    );
  }

  const shortDate = formatShortItemDate(item.publishedAt || item.fetchedAt, lang);
  if (shortDate) parts.push(shortDate);

  return parts.join('  ·  ');
}

function drawBrandedFooter(
  ctx: CanvasRenderingContext2D,
  cardX: number,
  footerY: number,
  cardW: number,
  footerH: number,
  cardRadius: number,
  primaryUrl: string,
  lang: Locale,
  palette: Palette,
): void {
  const innerPadX = 52;
  ctx.save();
  drawRoundedRectPath(ctx, cardX, footerY, cardW, footerH, [0, 0, cardRadius, cardRadius]);
  ctx.fillStyle = palette.footerBg;
  ctx.fill();

  // Subtle top hairline
  ctx.strokeStyle = palette.footerTopBorder;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(cardX, footerY + 0.5);
  ctx.lineTo(cardX + cardW, footerY + 0.5);
  ctx.stroke();

  // Left: Domain / URL + tagline
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';

  // Fit URL neatly so long paths never collide with the GitHub pill
  const maxUrlWidth = cardW - innerPadX * 2 - 280;
  let urlSize = 25;
  ctx.font = makeFont(700, urlSize, 'mono');
  while (urlSize > 18 && ctx.measureText(primaryUrl).width > maxUrlWidth) {
    urlSize -= 1;
    ctx.font = makeFont(700, urlSize, 'mono');
  }
  ctx.fillStyle = palette.footerAccent;
  ctx.fillText(primaryUrl, cardX + innerPadX, footerY + 26);

  const subtitle =
    lang === 'zh-CN'
      ? '免费开源 · AI 验货打分 · 中英双语信号雷达'
      : 'Free & Open Source · AI Scored · Bilingual Signal Radar';
  ctx.font = makeFont(500, 18, 'sans');
  ctx.fillStyle = palette.footerSub;
  ctx.fillText(subtitle, cardX + innerPadX, footerY + 64);

  // Right: GitHub repo badge
  ctx.font = makeFont(600, 16, 'mono');
  const repoWidth = ctx.measureText(GITHUB_REPO_LABEL).width + 28;
  const repoH = 38;
  const repoX = cardX + cardW - innerPadX - repoWidth;
  const repoY = footerY + Math.round((footerH - repoH) / 2);
  fillAndStrokeRoundedRect(
    ctx,
    repoX,
    repoY,
    repoWidth,
    repoH,
    10,
    palette.footerRepoBg,
    palette.footerRepoBorder,
    1,
  );
  ctx.fillStyle = palette.footerRepoText;
  ctx.textBaseline = 'middle';
  ctx.fillText(GITHUB_REPO_LABEL, repoX + 14, repoY + repoH / 2 + 0.5);
  ctx.restore();
}

/**
 * Pure HTML5 Canvas high-DPI Weekly Top 10 Poster renderer (1080px wide, dynamic height).
 */
export async function renderWeeklyPosterDataUrl(
  weekly: WeeklyTopResponse,
  opts: PosterRenderOptions,
): Promise<string> {
  const { lang, theme } = opts;
  const palette = PALETTES[theme];
  const mascot = await loadMascotImage();

  const outerPad = 36;
  const cardX = outerPad;
  const cardY = outerPad;
  const cardW = POSTER_WIDTH - outerPad * 2; // 1008px
  const cardRadius = 32;
  const innerPadX = 52;
  const contentW = cardW - innerPadX * 2; // 904px

  const rankBadgeW = 50;
  const rankGap = 20;
  const scorePillW = 68;
  const scoreGap = 18;
  const titleMaxW = contentW - rankBadgeW - rankGap - scorePillW - scoreGap;
  const bodyMaxW = contentW - rankBadgeW - rankGap;

  const measureCanvas = document.createElement('canvas');
  measureCanvas.width = POSTER_WIDTH;
  measureCanvas.height = 100;
  const mctx = measureCanvas.getContext('2d');
  if (!mctx) {
    throw new Error('Canvas 2D context is not available');
  }

  // Header layout calculations
  const dateRange = formatDotDateRange(weekly.weekStart, weekly.weekEnd);
  const packName = weekly.pack ? getPackLabel(weekly.pack, lang) : null;
  const headline =
    lang === 'zh-CN'
      ? packName
        ? `本周 ${packName} 必读 Top ${Math.max(weekly.items.length, 10)}`
        : '本周 AI & 开源必读 Top 10'
      : packName
        ? `Weekly ${packName} Top ${Math.max(weekly.items.length, 10)}`
        : 'Weekly AI & OSS Top 10';
  const statsLine =
    lang === 'zh-CN'
      ? `本周追踪 ${weekly.totalSignals} 条信号 · 精选 ${weekly.mustReadCount} 条必读 · 已按仓库去重`
      : `${weekly.totalSignals} signals tracked · ${weekly.mustReadCount} must-reads · deduplicated by repo`;

  mctx.font = makeFont(800, 42, 'sans');
  const headlineLines = wrapMixedText(mctx, headline, contentW, 2);
  mctx.font = makeFont(500, 21, 'sans');
  const statsLines = wrapMixedText(mctx, statsLine, contentW, 2);

  const headerTopPad = 46;
  const brandRowH = 56;
  const headlineLineH = 52;
  const statsLineH = 30;
  const headerBottomPad = 30;
  const headerH =
    headerTopPad +
    brandRowH +
    22 +
    headlineLines.length * headlineLineH +
    12 +
    statsLines.length * statsLineH +
    headerBottomPad;

  // Pre-measure every ranked item
  const items = weekly.items.slice(0, 10);
  interface MeasuredRow {
    item: ItemCard;
    rankStr: string;
    isTop3: boolean;
    score: number;
    titleLines: string[];
    metaLine: string;
    summaryLines: string[];
    rowH: number;
  }

  const titleLineH = 35;
  const summaryLineH = 29;
  const rowPadY = 24;

  const rows: MeasuredRow[] = items.map((item, idx) => {
    const rankNum = idx + 1;
    const rankStr = String(rankNum).padStart(2, '0');
    const score =
      typeof item.analysis?.score === 'number'
        ? Math.max(0, Math.min(100, Math.round(item.analysis.score)))
        : 0;

    mctx.font = makeFont(700, 25, 'sans');
    const titleLines = wrapMixedText(mctx, getLocalizedTitle(item, lang), titleMaxW, 2);

    const metaLine = buildItemMetaLine(item, lang);

    mctx.font = makeFont(400, 20, 'sans');
    const summaryText = getLocalizedSummary(item, lang, 170);
    const summaryLines = summaryText ? wrapMixedText(mctx, summaryText, bodyMaxW, 2) : [];

    const textBlockH =
      Math.max(rankBadgeW, titleLines.length * titleLineH) +
      8 +
      22 + // meta line
      (summaryLines.length > 0 ? 10 + summaryLines.length * summaryLineH : 0);

    return {
      item,
      rankStr,
      isTop3: rankNum <= 3,
      score,
      titleLines,
      metaLine,
      summaryLines,
      rowH: rowPadY + textBlockH + rowPadY,
    };
  });

  const listTopPad = 6;
  const listBottomPad = 12;
  const rowsTotalH =
    rows.length > 0
      ? rows.reduce((sum, r) => sum + r.rowH, 0)
      : 160;
  const footerH = 114;

  const cardH = headerH + listTopPad + rowsTotalH + listBottomPad + footerH;
  const totalH = cardH + outerPad * 2;

  const canvas = document.createElement('canvas');
  canvas.width = POSTER_WIDTH;
  canvas.height = totalH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context is not available');
  }

  // 1. Outer frame background
  ctx.fillStyle = palette.outerBg;
  ctx.fillRect(0, 0, POSTER_WIDTH, totalH);

  // 2. Elevated rounded inner card with crisp shadow
  ctx.save();
  ctx.shadowColor = palette.cardShadow;
  ctx.shadowBlur = 28;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 10;
  fillAndStrokeRoundedRect(ctx, cardX, cardY, cardW, cardH, cardRadius, palette.cardBg);
  ctx.restore();
  fillAndStrokeRoundedRect(ctx, cardX, cardY, cardW, cardH, cardRadius, undefined, palette.cardBorder, 1.5);

  // 3. Header section
  let cursorY = cardY + headerTopPad;
  const leftX = cardX + innerPadX;

  // Brand row: Mascot + Fathom + Date pill on right
  drawMascotBadge(ctx, mascot, leftX, cursorY, brandRowH, palette);

  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.font = makeFont(800, 28, 'sans');
  ctx.fillStyle = palette.ink;
  ctx.fillText('Fathom', leftX + brandRowH + 16, cursorY + 4);

  ctx.font = makeFont(500, 16, 'sans');
  ctx.fillStyle = palette.inkMuted;
  ctx.fillText(
    lang === 'zh-CN' ? 'AI 开发者信号雷达' : 'AI Developer Signal Radar',
    leftX + brandRowH + 16,
    cursorY + 35,
  );

  if (dateRange) {
    ctx.font = makeFont(600, 18, 'mono');
    const pillTextW = ctx.measureText(dateRange).width;
    const pillW = pillTextW + 32;
    const pillH = 38;
    const pillX = cardX + cardW - innerPadX - pillW;
    const pillY = cursorY + Math.round((brandRowH - pillH) / 2);

    fillAndStrokeRoundedRect(
      ctx,
      pillX,
      pillY,
      pillW,
      pillH,
      pillH / 2,
      palette.datePillBg,
      palette.datePillBorder,
      1.5,
    );
    ctx.fillStyle = palette.datePillText;
    ctx.textBaseline = 'middle';
    ctx.fillText(dateRange, pillX + 16, pillY + pillH / 2 + 0.5);
  }

  cursorY += brandRowH + 22;

  // Bold headline
  ctx.textBaseline = 'top';
  ctx.font = makeFont(800, 42, 'sans');
  ctx.fillStyle = palette.ink;
  for (const line of headlineLines) {
    ctx.fillText(line, leftX, cursorY);
    cursorY += headlineLineH;
  }

  cursorY += 12;

  // Concise stats line
  ctx.font = makeFont(500, 21, 'sans');
  ctx.fillStyle = palette.inkMuted;
  for (const line of statsLines) {
    ctx.fillText(line, leftX, cursorY);
    cursorY += statsLineH;
  }

  // Header bottom hairline divider
  const headerDividerY = cardY + headerH;
  ctx.strokeStyle = palette.divider;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(leftX, headerDividerY);
  ctx.lineTo(cardX + cardW - innerPadX, headerDividerY);
  ctx.stroke();

  // 4. Ranked Items list
  let rowY = headerDividerY + listTopPad;
  const textColX = leftX + rankBadgeW + rankGap;

  if (rows.length === 0) {
    ctx.font = makeFont(500, 24, 'sans');
    ctx.fillStyle = palette.inkMuted;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      lang === 'zh-CN' ? '本周暂无符合条件的高分信号' : 'No top signals available this week',
      cardX + cardW / 2,
      rowY + 80,
    );
    ctx.textAlign = 'left';
  } else {
    rows.forEach((row, index) => {
      const contentTop = rowY + rowPadY;

      // Rank badge (01-03 emerald highlight, 04-10 neutral zinc)
      const badgeSize = 46;
      const badgeY = contentTop + 2;
      fillAndStrokeRoundedRect(
        ctx,
        leftX,
        badgeY,
        badgeSize,
        badgeSize,
        13,
        row.isTop3 ? palette.rankTopBg : palette.rankOtherBg,
        row.isTop3 ? undefined : palette.rankOtherBorder,
        1.5,
      );
      ctx.font = makeFont(700, 21, 'mono');
      ctx.fillStyle = row.isTop3 ? palette.rankTopText : palette.rankOtherText;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(row.rankStr, leftX + badgeSize / 2, badgeY + badgeSize / 2 + 1);

      // Right-aligned score pill
      const scoreColors = getScoreBadgeColors(row.score, palette);
      const pillH = 38;
      const pillX = cardX + cardW - innerPadX - scorePillW;
      const pillY = contentTop + 4;
      fillAndStrokeRoundedRect(
        ctx,
        pillX,
        pillY,
        scorePillW,
        pillH,
        12,
        scoreColors.bg,
        scoreColors.border,
        1.5,
      );
      ctx.font = makeFont(700, 21, 'mono');
      ctx.fillStyle = scoreColors.text;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(row.score), pillX + scorePillW / 2, pillY + pillH / 2 + 1);

      // Title lines
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.font = makeFont(700, 25, 'sans');
      ctx.fillStyle = palette.ink;
      let yCursor = contentTop;
      for (const line of row.titleLines) {
        ctx.fillText(line, textColX, yCursor);
        yCursor += titleLineH;
      }

      // Ensure metadata starts cleanly below the rank badge if title was 1 line
      yCursor = Math.max(yCursor + 6, contentTop + rankBadgeW + 2);

      // Quiet source & stars line
      ctx.font = makeFont(500, 17, 'sans');
      ctx.fillStyle = palette.inkFaint;
      const metaWrapped = wrapMixedText(ctx, row.metaLine, bodyMaxW, 1);
      if (metaWrapped[0]) {
        ctx.fillText(metaWrapped[0], textColX, yCursor);
      }
      yCursor += 26;

      // Summary lines (1-2 lines)
      if (row.summaryLines.length > 0) {
        yCursor += 4;
        ctx.font = makeFont(400, 20, 'sans');
        ctx.fillStyle = palette.inkSecondary;
        for (const sLine of row.summaryLines) {
          ctx.fillText(sLine, textColX, yCursor);
          yCursor += summaryLineH;
        }
      }

      rowY += row.rowH;

      // Hairline divider between rows
      if (index < rows.length - 1) {
        ctx.strokeStyle = palette.divider;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(leftX, rowY);
        ctx.lineTo(cardX + cardW - innerPadX, rowY);
        ctx.stroke();
      }
    });
  }

  // 5. Branded Footer Strip
  const footerY = cardY + cardH - footerH;
  drawBrandedFooter(
    ctx,
    cardX,
    footerY,
    cardW,
    footerH,
    cardRadius,
    PUBLIC_SITE_HOST,
    lang,
    palette,
  );

  // Re-stroke card outer border cleanly on top
  fillAndStrokeRoundedRect(ctx, cardX, cardY, cardW, cardH, cardRadius, undefined, palette.cardBorder, 1.5);

  return canvas.toDataURL('image/png');
}

/**
 * Pure HTML5 Canvas Single-Item Share Card renderer (1080px wide, ~780-1150px dynamic height).
 */
export async function renderItemShareCardDataUrl(
  item: ItemCard | ItemDetail,
  opts: PosterRenderOptions,
): Promise<string> {
  const { lang, theme } = opts;
  const palette = PALETTES[theme];
  const mascot = await loadMascotImage();

  const outerPad = 36;
  const cardX = outerPad;
  const cardY = outerPad;
  const cardW = POSTER_WIDTH - outerPad * 2; // 1008px
  const cardRadius = 32;
  const innerPadX = 52;
  const contentW = cardW - innerPadX * 2; // 904px

  const measureCanvas = document.createElement('canvas');
  measureCanvas.width = POSTER_WIDTH;
  measureCanvas.height = 100;
  const mctx = measureCanvas.getContext('2d');
  if (!mctx) {
    throw new Error('Canvas 2D context is not available');
  }

  const primaryTitle = getLocalizedTitle(item, lang);
  const secondaryTitle = getSecondaryTitle(item, lang);
  const shortSource = formatShortSourceName(item.sourceName, lang);
  const category = getSemanticCategory(item, lang);
  const categoryStyle = CATEGORY_COLORS[theme][category.key];
  const score =
    typeof item.analysis?.score === 'number'
      ? Math.max(0, Math.min(100, Math.round(item.analysis.score)))
      : 0;
  const scoreColors = getScoreBadgeColors(score, palette);
  const verdictRaw = (item.analysis?.verdict || 'skim').toLowerCase();
  const verdictLabel =
    verdictRaw === 'must_read'
      ? lang === 'zh-CN'
        ? '必读推荐'
        : 'Must Read'
      : verdictRaw === 'skip'
        ? lang === 'zh-CN'
          ? '跳过'
          : 'Skip'
        : lang === 'zh-CN'
          ? '值得速览'
          : 'Worth Skimming';

  const summaryText = getLocalizedSummary(item, lang, 360);
  const highlights = getLocalizedHighlights(item, lang, 3);

  // Measure title & secondary title
  mctx.font = makeFont(800, 38, 'sans');
  const titleLines = wrapMixedText(mctx, primaryTitle, contentW, 3);
  const titleLineH = 50;

  mctx.font = makeFont(500, 20, 'sans');
  const secondaryLines = secondaryTitle
    ? wrapMixedText(mctx, secondaryTitle, contentW, 2)
    : [];
  const secondaryLineH = 28;

  // Quiet meta row (stars / author / domain / date)
  const metaParts: string[] = [];
  const stars = typeof item.metadata?.stars === 'number' ? item.metadata.stars : null;
  const hnPoints = typeof item.metadata?.hn_points === 'number' ? item.metadata.hn_points : null;
  const hfUpvotes = typeof item.metadata?.upvotes === 'number' ? item.metadata.upvotes : null;
  if (stars !== null && stars > 0) metaParts.push(`★ ${formatCompactNumber(stars)} stars`);
  if (hnPoints !== null && hnPoints > 0) {
    metaParts.push(lang === 'zh-CN' ? `▲ ${hnPoints} 分` : `▲ ${hnPoints} pts`);
  }
  if (hfUpvotes !== null && hfUpvotes > 0) {
    metaParts.push(lang === 'zh-CN' ? `▲ ${hfUpvotes} 赞` : `▲ ${hfUpvotes} upvotes`);
  }
  if ((item.resonanceCount ?? 1) >= 2) {
    metaParts.push(
      lang === 'zh-CN' ? `${item.resonanceCount} 源共振` : `${item.resonanceCount} sources`,
    );
  }
  const domain = extractDisplayDomain(item.canonicalUrl);
  if (domain) metaParts.push(domain);
  const shortDate = formatShortItemDate(item.publishedAt || item.fetchedAt, lang);
  if (shortDate) metaParts.push(shortDate);
  const metaLine = metaParts.join('  ·  ');

  // Measure AI Scorecard Box contents
  const boxPadX = 34;
  const boxPadY = 30;
  const boxInnerW = contentW - boxPadX * 2;
  const summaryLineH = 34;
  mctx.font = makeFont(400, 23, 'sans');
  const summaryLines = summaryText ? wrapMixedText(mctx, summaryText, boxInnerW, 6) : [];

  const highlightLineH = 30;
  const highlightTextW = boxInnerW - 26;
  mctx.font = makeFont(500, 20, 'sans');
  const measuredHighlights = highlights.map((h) => wrapMixedText(mctx, h, highlightTextW, 2));

  const scorecardHeaderH = 38;
  const progressBarSectionH = 24;
  const summaryBlockH = summaryLines.length > 0 ? 22 + summaryLines.length * summaryLineH : 0;
  const highlightsBlockH =
    measuredHighlights.length > 0
      ? 24 +
        measuredHighlights.reduce((acc, lines, idx) => {
          return acc + lines.length * highlightLineH + (idx > 0 ? 12 : 0);
        }, 0)
      : 0;

  const scorecardH =
    boxPadY +
    scorecardHeaderH +
    14 +
    progressBarSectionH +
    summaryBlockH +
    highlightsBlockH +
    boxPadY;

  const topPad = 46;
  const brandRowH = 54;
  const titleBlockH =
    titleLines.length * titleLineH +
    (secondaryLines.length > 0 ? 12 + secondaryLines.length * secondaryLineH : 0) +
    (metaLine ? 16 + 24 : 0);
  const footerH = 114;

  const cardH = Math.max(
    720,
    topPad + brandRowH + 34 + titleBlockH + 32 + scorecardH + 40 + footerH,
  );
  const totalH = cardH + outerPad * 2;

  const canvas = document.createElement('canvas');
  canvas.width = POSTER_WIDTH;
  canvas.height = totalH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context is not available');
  }

  // 1. Outer frame
  ctx.fillStyle = palette.outerBg;
  ctx.fillRect(0, 0, POSTER_WIDTH, totalH);

  // 2. Elevated rounded card
  ctx.save();
  ctx.shadowColor = palette.cardShadow;
  ctx.shadowBlur = 28;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 10;
  fillAndStrokeRoundedRect(ctx, cardX, cardY, cardW, cardH, cardRadius, palette.cardBg);
  ctx.restore();
  fillAndStrokeRoundedRect(ctx, cardX, cardY, cardW, cardH, cardRadius, undefined, palette.cardBorder, 1.5);

  const leftX = cardX + innerPadX;
  let y = cardY + topPad;

  // 3. Brand Header + Source + Category Pill
  drawMascotBadge(ctx, mascot, leftX, y, brandRowH, palette);

  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.font = makeFont(800, 26, 'sans');
  ctx.fillStyle = palette.ink;
  ctx.fillText('Fathom', leftX + brandRowH + 16, y + 4);

  ctx.font = makeFont(500, 17, 'sans');
  ctx.fillStyle = palette.inkMuted;
  ctx.fillText(shortSource || 'Fathom Signal', leftX + brandRowH + 16, y + 33);

  // Single pastel semantic category pill on right
  ctx.font = makeFont(600, 18, 'sans');
  const catTextW = ctx.measureText(category.label).width;
  const catPillW = catTextW + 30;
  const catPillH = 38;
  const catPillX = cardX + cardW - innerPadX - catPillW;
  const catPillY = y + Math.round((brandRowH - catPillH) / 2);

  fillAndStrokeRoundedRect(
    ctx,
    catPillX,
    catPillY,
    catPillW,
    catPillH,
    catPillH / 2,
    categoryStyle.bg,
    categoryStyle.border,
    1.5,
  );
  ctx.fillStyle = categoryStyle.text;
  ctx.textBaseline = 'middle';
  ctx.fillText(category.label, catPillX + 15, catPillY + catPillH / 2 + 0.5);

  y += brandRowH + 34;

  // 4. Headline + Secondary original title + Meta line
  ctx.textBaseline = 'top';
  ctx.font = makeFont(800, 38, 'sans');
  ctx.fillStyle = palette.ink;
  for (const line of titleLines) {
    ctx.fillText(line, leftX, y);
    y += titleLineH;
  }

  if (secondaryLines.length > 0) {
    y += 12;
    ctx.font = makeFont(500, 20, 'sans');
    ctx.fillStyle = palette.inkMuted;
    for (const line of secondaryLines) {
      ctx.fillText(line, leftX, y);
      y += secondaryLineH;
    }
  }

  if (metaLine) {
    y += 16;
    ctx.font = makeFont(500, 18, 'sans');
    ctx.fillStyle = palette.inkFaint;
    const fittedMeta = wrapMixedText(ctx, metaLine, contentW, 1)[0] || metaLine;
    ctx.fillText(fittedMeta, leftX, y);
    y += 24;
  }

  y += 32;

  // 5. AI Scorecard Box
  fillAndStrokeRoundedRect(
    ctx,
    leftX,
    y,
    contentW,
    scorecardH,
    22,
    palette.surfaceSoft,
    palette.surfaceSoftBorder,
    1.5,
  );

  let boxY = y + boxPadY;
  const boxLeftX = leftX + boxPadX;
  const boxRightX = leftX + contentW - boxPadX;

  // Scorecard header row: Label + Verdict pill + Score/100
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.font = makeFont(700, 21, 'sans');
  ctx.fillStyle = palette.ink;
  const scorecardTitle = lang === 'zh-CN' ? 'AI 验货评分' : 'AI Verification Score';
  const titleW = ctx.measureText(scorecardTitle).width;
  ctx.fillText(scorecardTitle, boxLeftX, boxY + scorecardHeaderH / 2);

  // Verdict pill next to scorecard title
  ctx.font = makeFont(600, 16, 'sans');
  const verdictW = ctx.measureText(verdictLabel).width + 22;
  const verdictH = 30;
  const verdictX = boxLeftX + titleW + 14;
  const verdictY = boxY + Math.round((scorecardHeaderH - verdictH) / 2);
  fillAndStrokeRoundedRect(
    ctx,
    verdictX,
    verdictY,
    verdictW,
    verdictH,
    verdictH / 2,
    scoreColors.bg,
    scoreColors.border,
    1.2,
  );
  ctx.fillStyle = scoreColors.text;
  ctx.fillText(verdictLabel, verdictX + 11, verdictY + verdictH / 2 + 0.5);

  // Score number on the right: e.g. 89 / 100
  ctx.textAlign = 'right';
  ctx.font = makeFont(600, 19, 'mono');
  ctx.fillStyle = palette.inkMuted;
  const denomText = ' / 100';
  const denomW = ctx.measureText(denomText).width;
  ctx.fillText(denomText, boxRightX, boxY + scorecardHeaderH / 2 + 2);

  ctx.font = makeFont(800, 32, 'mono');
  ctx.fillStyle = scoreColors.text;
  ctx.fillText(String(score), boxRightX - denomW, boxY + scorecardHeaderH / 2);

  boxY += scorecardHeaderH + 14;

  // Emerald/Amber score progress bar
  const barH = 10;
  fillAndStrokeRoundedRect(ctx, boxLeftX, boxY, boxInnerW, barH, barH / 2, palette.progressTrack);
  const fillW = Math.max(barH, Math.round((boxInnerW * Math.max(4, score)) / 100));
  fillAndStrokeRoundedRect(ctx, boxLeftX, boxY, fillW, barH, barH / 2, scoreColors.bar);

  boxY += progressBarSectionH;

  // Summary text
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  if (summaryLines.length > 0) {
    boxY += 22;
    ctx.font = makeFont(400, 23, 'sans');
    ctx.fillStyle = palette.ink;
    for (const line of summaryLines) {
      ctx.fillText(line, boxLeftX, boxY);
      boxY += summaryLineH;
    }
  }

  // Up to 3 clean dot highlights
  if (measuredHighlights.length > 0) {
    boxY += 24;
    ctx.strokeStyle = palette.divider;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(boxLeftX, boxY - 12);
    ctx.lineTo(boxRightX, boxY - 12);
    ctx.stroke();

    ctx.font = makeFont(500, 20, 'sans');
    measuredHighlights.forEach((hLines, idx) => {
      if (idx > 0) boxY += 12;

      // Emerald bullet dot
      ctx.fillStyle = palette.accentEmerald;
      ctx.beginPath();
      ctx.arc(boxLeftX + 7, boxY + 13, 4.5, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = palette.inkSecondary;
      for (const hLine of hLines) {
        ctx.fillText(hLine, boxLeftX + 24, boxY);
        boxY += highlightLineH;
      }
    });
  }

  // 6. Branded Footer Strip
  const footerY = cardY + cardH - footerH;
  drawBrandedFooter(
    ctx,
    cardX,
    footerY,
    cardW,
    footerH,
    cardRadius,
    `${PUBLIC_SITE_HOST}/items/${item.id}`,
    lang,
    palette,
  );

  // Re-stroke card border cleanly on top
  fillAndStrokeRoundedRect(ctx, cardX, cardY, cardW, cardH, cardRadius, undefined, palette.cardBorder, 1.5);

  return canvas.toDataURL('image/png');
}

/**
 * Generates clean, publication-ready Markdown for Weekly Top 10 sharing.
 */
export function buildWeeklyMarkdown(weekly: WeeklyTopResponse, lang: Locale): string {
  const dateRange = formatReadableDateRange(weekly.weekStart, weekly.weekEnd, lang);
  const packName = weekly.pack ? getPackLabel(weekly.pack, lang) : null;

  const lines: string[] = [];
  if (lang === 'zh-CN') {
    const title = packName
      ? `# Fathom 本周必读 Top ${weekly.items.length || 10} · ${packName} (${dateRange})`
      : `# Fathom 本周 AI & 开源必读 Top ${weekly.items.length || 10} (${dateRange})`;
    lines.push(title);
    lines.push('');
    lines.push(
      `> 本周共追踪 **${weekly.totalSignals}** 条信号，AI 验货精选 **${weekly.mustReadCount}** 条必读（已按仓库去重）。`,
    );
  } else {
    const title = packName
      ? `# Fathom Weekly Top ${weekly.items.length || 10} · ${packName} (${dateRange})`
      : `# Fathom Weekly AI & OSS Top ${weekly.items.length || 10} (${dateRange})`;
    lines.push(title);
    lines.push('');
    lines.push(
      `> Tracked **${weekly.totalSignals}** signals this week · **${weekly.mustReadCount}** must-reads selected by AI scoring (deduplicated by repo).`,
    );
  }

  lines.push('');

  weekly.items.forEach((item, index) => {
    const num = index + 1;
    const title = getLocalizedTitle(item, lang).replace(/[\r\n]+/g, ' ').replace(/\]/g, '\\]').trim();
    const score =
      typeof item.analysis?.score === 'number' ? Math.round(item.analysis.score) : null;
    const source = formatShortSourceName(item.sourceName, lang);
    const stars = typeof item.metadata?.stars === 'number' ? item.metadata.stars : null;
    const hnPoints = typeof item.metadata?.hn_points === 'number' ? item.metadata.hn_points : null;

    const metaBits: string[] = [];
    if (score !== null) metaBits.push(`${score}/100`);
    if (source) metaBits.push(source);
    if (stars !== null && stars > 0) metaBits.push(`★ ${formatCompactNumber(stars)}`);
    else if (hnPoints !== null && hnPoints > 0) {
      metaBits.push(lang === 'zh-CN' ? `▲ ${hnPoints} 分` : `▲ ${hnPoints} pts`);
    }
    if ((item.resonanceCount ?? 1) >= 2) {
      metaBits.push(
        lang === 'zh-CN' ? `${item.resonanceCount} 源共振` : `${item.resonanceCount} sources`,
      );
    }

    const metaSuffix = metaBits.length > 0 ? ` — \`${metaBits.join(' · ')}\`` : '';
    const summary = getLocalizedSummary(item, lang, 220).replace(/[\r\n]+/g, ' ').trim();

    lines.push(`${num}. **[${title}](${item.canonicalUrl})**${metaSuffix}`);
    if (summary) {
      lines.push(`   ${summary}`);
    }
    lines.push('');
  });

  lines.push('---');
  if (lang === 'zh-CN') {
    lines.push(
      `由 [Fathom 信号雷达](${PUBLIC_SITE_URL}/weekly) 生成 · 开源项目：[ljbclannad/fathom](https://github.com/ljbclannad/fathom)`,
    );
  } else {
    lines.push(
      `Generated by [Fathom Signal Radar](${PUBLIC_SITE_URL}/weekly) · Open Source: [ljbclannad/fathom](https://github.com/ljbclannad/fathom)`,
    );
  }

  return lines.join('\n');
}

/**
 * Triggers a clean browser PNG download from a Canvas data URL.
 */
export function downloadPngDataUrl(dataUrl: string, filename: string): void {
  if (typeof document === 'undefined' || !dataUrl) return;
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = filename.endsWith('.png') ? filename : `${filename}.png`;
  document.body.appendChild(link);
  link.click();
  link.remove();
}

function pngDataUrlToBlob(dataUrl: string): Blob | null {
  const parts = dataUrl.split(',');
  if (parts.length < 2) return null;
  const header = parts[0];
  const base64 = parts[1];
  const mimeMatch = header.match(/data:([^;]+);base64/i);
  const mime = mimeMatch ? mimeMatch[1] : 'image/png';
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

/**
 * Copies a PNG data URL to the system clipboard using ClipboardItem when supported.
 * Returns `false` cleanly if unsupported or blocked by browser permissions.
 */
export async function copyPngDataUrlToClipboard(dataUrl: string): Promise<boolean> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.clipboard?.write ||
    typeof ClipboardItem === 'undefined'
  ) {
    return false;
  }

  try {
    const blob = pngDataUrlToBlob(dataUrl);
    if (!blob) return false;
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    return true;
  } catch {
    return false;
  }
}
