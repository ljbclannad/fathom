import { Hono } from 'hono';
import { requireAuth } from '../auth';
import { getSql } from '../db';
import type { AppEnv, ItemCard } from '../types';
import { queryItemCards } from './items';

export function buildLibraryMarkdownExport(saved: ItemCard[], generatedAt = new Date().toISOString()): string {
  const lines: string[] = [];
  lines.push('# Fathom Library Export');
  lines.push('');
  lines.push(`> Generated: ${generatedAt} | Bookmarked signals: ${saved.length}`);
  lines.push('');

  for (const item of saved) {
    lines.push(`## ${item.title}`);
    lines.push('');
    lines.push(`- **URL**: ${item.canonicalUrl}`);
    lines.push(
      `- **Pack**: \`${item.packCode}\` | **Type**: \`${item.contentType}\` | **Provenance**: \`${item.provenance}\``
    );

    if (item.analysis) {
      let verdictLine = `- **Verdict**: \`${item.analysis.verdict}\` (Score: ${item.analysis.score}/100)`;
      if (item.analysis.securityReport) {
        verdictLine += ` | **Security Risk**: \`${item.analysis.securityReport.risk_level}\``;
      }
      lines.push(verdictLine);
      lines.push(`- **One-liner**: ${item.analysis.oneLiner}`);

      if (item.analysis.highlights && item.analysis.highlights.length > 0) {
        lines.push('');
        lines.push('### Verified Highlights');
        for (const h of item.analysis.highlights) {
          lines.push(`- ${h}`);
        }
      }
    }

    if (item.note?.noteMarkdown && item.note.noteMarkdown.trim()) {
      lines.push('');
      lines.push('### Personal Notes');
      lines.push('');
      lines.push(item.note.noteMarkdown);
    }

    lines.push('');
    lines.push('---');
    lines.push('');
  }

  return lines.join('\n');
}

export const libraryRoutes = new Hono<AppEnv>();

libraryRoutes.get('/', async (c) => {
  const user = c.get('user') ?? null;
  if (!user) {
    return c.json([]);
  }

  const sql = getSql(c.env);
  const items = await queryItemCards(
    sql,
    {
      pack: c.req.query('pack'),
      q: c.req.query('q'),
      bookmarkedOnly: true,
      sort: c.req.query('sort') ?? 'score',
      limit: 200,
      cluster: false,
      allowExtendedLimit: true,
    },
    user.id
  );
  return c.json(items);
});

libraryRoutes.get('/export', requireAuth, async (c) => {
  const user = c.get('user')!;
  const sql = getSql(c.env);

  const saved = await queryItemCards(
    sql,
    {
      pack: c.req.query('pack'),
      q: c.req.query('q'),
      bookmarkedOnly: true,
      limit: 300,
      cluster: false,
      allowExtendedLimit: true,
    },
    user.id
  );

  const now = new Date();
  const dateStr = now.toISOString().slice(0, 10);
  const filename = `fathom-library-${dateStr}.md`;
  const markdown = buildLibraryMarkdownExport(saved, now.toISOString());

  return new Response(markdown, {
    status: 200,
    headers: {
      'Content-Type': 'text/markdown; charset=UTF-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
    },
  });
});
