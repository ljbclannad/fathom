import type { ItemCard } from '../types';

/**
 * Copy plain text to the clipboard with a safe textarea/execCommand fallback
 * for non-HTTPS or restricted browser environments.
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to legacy textarea copy
    }
  }

  if (typeof document === 'undefined') {
    return false;
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

/**
 * Format an item as a single-line Markdown citation ready to paste into
 * Obsidian, Feishu, Notion, or engineering notes:
 *   - **[Title](canonicalUrl)** (92/100) — One-liner summary
 */
export function formatMarkdownCitation(
  item: Pick<ItemCard, 'title' | 'canonicalUrl' | 'rawSummary' | 'analysis'>
): string {
  const cleanTitle = item.title.replace(/[\r\n]+/g, ' ').replace(/\]/g, '\\]').trim();
  const score =
    typeof item.analysis?.score === 'number' ? ` (${item.analysis.score}/100)` : '';
  const summarySource = item.analysis?.oneLiner || item.rawSummary || '';
  const cleanSummary = summarySource.replace(/[\r\n]+/g, ' ').trim();
  const suffix = cleanSummary ? ` — ${cleanSummary}` : '';

  return `- **[${cleanTitle}](${item.canonicalUrl})**${score}${suffix}`;
}
