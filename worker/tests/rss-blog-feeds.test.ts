import { describe, expect, it } from 'vitest';
import { parseFeedMetadataAndItems, parseFeedXml } from '../src/collectors/rss';

function repeatEscapedHtmlParagraphs(count: number, label: string): string {
  // Each paragraph contributes 6 standard XML entities (&lt;, &gt;, &lt;, &gt;, &quot;, &amp;).
  // With count >= 220, a single feed exceeds fast-xml-parser's default maxTotalExpansions=1000.
  return Array.from(
    { length: count },
    (_, i) =>
      `&lt;p&gt;${label} section #${i + 1}: &lt;code&gt;eval(&quot;agent &amp; harness&quot;)&lt;/code&gt; benchmark notes.&lt;/p&gt;`
  ).join('\n');
}

describe('RSS/Atom full-text AI engineering blog feeds (>1000 XML entities)', () => {
  it("parses Simon Willison's Weblog Atom feed with feed-level author and >1,200 entities", () => {
    const bodyHtml = repeatEscapedHtmlParagraphs(240, 'Datasette');
    const simonAtomXml = `<?xml version="1.0" encoding="utf-8"?>
<feed xml:lang="en-us" xmlns="http://www.w3.org/2005/Atom">
  <title>Simon Willison's Weblog</title>
  <link href="http://simonwillison.net/" rel="alternate"/>
  <link href="http://simonwillison.net/atom/everything/" rel="self"/>
  <id>http://simonwillison.net/</id>
  <updated>2026-12-16T23:54:15+00:00</updated>
  <author><name>Simon Willison</name></author>
  <entry>
    <title>Datasette Enrichments (Datasette Advent Day 16)</title>
    <link href="https://simonwillison.net/2026/Dec/16/datasette-enrichments/" rel="alternate"/>
    <published>2026-12-16T23:54:15+00:00</published>
    <updated>2026-12-16T23:54:15+00:00</updated>
    <id>https://simonwillison.net/2026/Dec/16/datasette-enrichments/</id>
    <summary type="html">${bodyHtml}</summary>
  </entry>
  <entry>
    <title>Running Coding Agents in Isolated Sandboxes</title>
    <link href="https://simonwillison.net/2026/Dec/15/agent-sandboxes/" rel="alternate"/>
    <published>2026-12-15T18:20:00+00:00</published>
    <updated>2026-12-15T18:20:00+00:00</updated>
    <id>https://simonwillison.net/2026/Dec/15/agent-sandboxes/</id>
    <summary type="html">&lt;p&gt;Notes on &lt;strong&gt;ephemeral containers&lt;/strong&gt; and tool permissions.&lt;/p&gt;</summary>
  </entry>
</feed>`;

    const parsed = parseFeedMetadataAndItems(
      simonAtomXml,
      "Simon Willison's Weblog",
      'article',
      'engineering_blog',
      8
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.feedType).toBe('atom');
    expect(parsed?.title).toBe("Simon Willison's Weblog");
    expect(parsed?.items).toHaveLength(2);

    const first = parsed!.items[0];
    expect(first.title).toBe('Datasette Enrichments (Datasette Advent Day 16)');
    expect(first.canonicalUrl).toBe('https://simonwillison.net/2026/Dec/16/datasette-enrichments');
    expect(first.author).toBe('Simon Willison');
    expect(first.publishedAt).toBe('2026-12-16T23:54:15.000Z');
    expect(first.rawSummary).toContain('Datasette section #1: eval("agent & harness")');
    expect(first.rawSummary).not.toContain('<p>');
    expect(first.rawContent.length).toBeGreaterThan(1000);
    expect(first.metadata.source_name).toBe("Simon Willison's Weblog");
  });

  it("parses Lil'Log (Lilian Weng) Hugo RSS 2.0 feed with numeric entities and >1,100 entities", () => {
    const bodyHtml = repeatEscapedHtmlParagraphs(210, 'Harness');
    const lilLogRssXml = `<?xml version="1.0" encoding="utf-8" standalone="yes"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:content="http://purl.org/rss/1.0/modules/content/">
  <channel>
    <title>Lil&#39;Log</title>
    <link>https://lilianweng.github.io/</link>
    <description>Recent content on Lil&#39;Log</description>
    <generator>Hugo -- gohugo.io</generator>
    <language>en-us</language>
    <lastBuildDate>Sat, 04 Jul 2026 00:00:00 +0000</lastBuildDate>
    <atom:link href="https://lilianweng.github.io/index.xml" rel="self" type="application/rss+xml" />
    <item>
      <title>Harness Engineering for Self-Improvement</title>
      <link>https://lilianweng.github.io/posts/2026-07-04-harness/</link>
      <pubDate>Sat, 04 Jul 2026 00:00:00 +0000</pubDate>
      <guid>https://lilianweng.github.io/posts/2026-07-04-harness/</guid>
      <description>${bodyHtml}</description>
    </item>
    <item>
      <title>Scaling Laws, Carefully</title>
      <link>https://lilianweng.github.io/posts/2026-06-24-scaling-laws/</link>
      <pubDate>Wed, 24 Jun 2026 00:00:00 +0000</pubDate>
      <guid>https://lilianweng.github.io/posts/2026-06-24-scaling-laws/</guid>
      <description>&lt;p&gt;Scaling laws are one of the most critical empirical findings in deep learning.&lt;/p&gt;</description>
    </item>
  </channel>
</rss>`;

    const parsed = parseFeedMetadataAndItems(
      lilLogRssXml,
      "Lil'Log (Lilian Weng)",
      'article',
      'engineering_blog',
      6
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.feedType).toBe('rss');
    expect(parsed?.title).toBe("Lil'Log");
    expect(parsed?.items).toHaveLength(2);

    const first = parsed!.items[0];
    expect(first.title).toBe('Harness Engineering for Self-Improvement');
    expect(first.canonicalUrl).toBe('https://lilianweng.github.io/posts/2026-07-04-harness');
    expect(first.author).toBe("Lil'Log");
    expect(first.publishedAt).toBe('2026-07-04T00:00:00.000Z');
    expect(first.rawSummary).toContain('Harness section #1');
    expect(first.rawContent).not.toContain('&lt;p&gt;');
  });

  it('parses Chip Huyen full-text Jekyll RSS 2.0 feed with >1,500 XML entities', () => {
    const bodyHtml = repeatEscapedHtmlParagraphs(280, 'Production AI');
    const chipRssXml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>Chip Huyen</title>
    <description>I work to bring AI into production. I write about AI system design.</description>
    <link>https://huyenchip.com</link>
    <atom:link href="https://huyenchip.com/feed.xml" rel="self" type="application/rss+xml" />
    <item>
      <title>Common pitfalls when building generative AI applications</title>
      <description>${bodyHtml}</description>
      <pubDate>Thu, 16 Jan 2025 00:00:00 +0000</pubDate>
      <link>https://huyenchip.com//2025/01/16/ai-engineering-pitfalls.html</link>
      <guid isPermaLink="true">https://huyenchip.com//2025/01/16/ai-engineering-pitfalls.html</guid>
    </item>
    <item>
      <title>Agents</title>
      <description>&lt;p&gt;Intelligent agents are considered by many to be the ultimate goal of AI.&lt;/p&gt;</description>
      <pubDate>Tue, 07 Jan 2025 00:00:00 +0000</pubDate>
      <link>https://huyenchip.com//2025/01/07/agents.html</link>
      <guid isPermaLink="true">https://huyenchip.com//2025/01/07/agents.html</guid>
    </item>
  </channel>
</rss>`;

    const items = parseFeedXml(chipRssXml, 'Chip Huyen', 'article', 'engineering_blog', 6);
    expect(items).toHaveLength(2);

    const first = items[0];
    expect(first.title).toBe('Common pitfalls when building generative AI applications');
    expect(first.canonicalUrl).toBe('https://huyenchip.com//2025/01/16/ai-engineering-pitfalls.html');
    expect(first.author).toBe('Chip Huyen');
    expect(first.publishedAt).toBe('2025-01-16T00:00:00.000Z');
    expect(first.rawSummary).toContain('Production AI section #1');
    expect(first.rawContent.length).toBeGreaterThan(1000);
    expect(first.metadata.feed_format).toBe('rss');
  });
});
