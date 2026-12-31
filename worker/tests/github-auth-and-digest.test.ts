import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  askAboutItem,
  buildDeterministicDigestMarkdown,
  ensureDailyDigest,
  formatDigestDateUtc,
  listDigests,
  resolveDigestCandidateDisplay,
  type DigestCandidate,
} from '../src/analyzer/qaAndDigest';
import {
  buildGitHubHeaders,
  collectGitHubRelease,
  collectGitHubSearch,
  inspectGitHubRepo,
} from '../src/collectors/github';
import type { SourceItem, WorkerEnv } from '../src/types';
import { closeAllTestD1, createTestD1, insertRow } from './helpers/d1Harness';

afterEach(() => {
  closeAllTestD1();
});

function createTestEnv(overrides: Partial<WorkerEnv> = {}): WorkerEnv {
  return {
    ASSETS: { fetch: async () => new Response('ok') } as unknown as Fetcher,
    FATHOM_ADMIN_PASSWORD: 'test-password',
    FATHOM_AUTH_JWT_SECRET: 'test-jwt-secret-with-at-least-32-chars',
    FATHOM_ANALYSIS_LANGUAGE: 'zh-CN',
    FATHOM_DIGEST_HOURS: '24',
    ...overrides,
  };
}

function makeSource(overrides: Partial<SourceItem>): SourceItem {
  const now = '2026-12-14T10:00:00.000Z';
  return {
    id: 1,
    packCode: 'ai_agent',
    sourceType: 'github_search',
    name: 'Test GitHub Source',
    endpoint: 'topic:agent-skills',
    configJson: {},
    fetchIntervalMin: 120,
    enabled: true,
    lastFetchedAt: null,
    lastError: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe('GitHub auth headers & token propagation', () => {
  it('supports both fine-grained (github_pat_) and classic (ghp_) tokens with required GitHub API headers', () => {
    const patHeaders = buildGitHubHeaders({ FATHOM_GITHUB_TOKEN: '  github_pat_11ABC_example  ' });
    expect(patHeaders).toEqual({
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'Fathom-Radar/1.0',
      Authorization: 'Bearer github_pat_11ABC_example',
    });

    const classicHeaders = buildGitHubHeaders({ FATHOM_GITHUB_TOKEN: 'ghp_classic123456' });
    expect(classicHeaders).toEqual({
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'Fathom-Radar/1.0',
      Authorization: 'Bearer ghp_classic123456',
    });

    const unauthHeaders = buildGitHubHeaders({ FATHOM_GITHUB_TOKEN: '   ' });
    expect(unauthHeaders).toEqual({
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'Fathom-Radar/1.0',
    });
    expect(unauthHeaders.Authorization).toBeUndefined();
  });

  it('passes Bearer token & API headers to Search, Releases, and Repo/README/SKILL.md inspection calls', async () => {
    const capturedRequests: Array<{ url: string; headers: Record<string, string> }> = [];
    const skillBase64 = btoa('# My Skill\nSafe read-only workspace search.');
    const readmeBase64 = btoa('# Agent Kit\nPortable agent skill harness.');

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const rawHeaders = init?.headers as Record<string, string> | undefined;
      capturedRequests.push({ url, headers: { ...(rawHeaders ?? {}) } });

      if (url.includes('/search/repositories')) {
        return new Response(
          JSON.stringify({
            items: [
              {
                html_url: 'https://github.com/acme/agent-kit',
                full_name: 'acme/agent-kit',
                description: 'Portable skill harness',
                stargazers_count: 120,
                forks_count: 14,
                language: 'TypeScript',
                topics: ['agent-skills'],
                owner: { login: 'acme' },
                pushed_at: '2026-12-14T08:00:00Z',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/releases?')) {
        return new Response(
          JSON.stringify([
            {
              draft: false,
              prerelease: false,
              html_url: 'https://github.com/acme/agent-kit/releases/tag/v1.2.0',
              tag_name: 'v1.2.0',
              name: 'v1.2.0',
              body: 'Adds isolated MCP execution.',
              author: { login: 'acme' },
              published_at: '2026-12-14T09:00:00Z',
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/repos/acme/agent-kit')) {
        return new Response(
          JSON.stringify({
            full_name: 'acme/agent-kit',
            description: 'Portable skill harness',
            stargazers_count: 120,
            forks_count: 14,
            open_issues_count: 2,
            language: 'TypeScript',
            default_branch: 'main',
            topics: ['agent-skills'],
            owner: { login: 'acme' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/repos/acme/agent-kit/contents')) {
        return new Response(
          JSON.stringify([{ name: 'skills', path: 'skills', type: 'dir' }]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/repos/acme/agent-kit/contents/skills')) {
        return new Response(
          JSON.stringify([{ name: 'SKILL.md', path: 'skills/SKILL.md', type: 'file' }]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/repos/acme/agent-kit/readme')) {
        return new Response(JSON.stringify({ content: readmeBase64 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/repos/acme/agent-kit/contents/skills/SKILL.md')) {
        return new Response(JSON.stringify({ content: skillBase64 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('Not Found', { status: 404 });
    });

    try {
      const env = createTestEnv({ FATHOM_GITHUB_TOKEN: 'github_pat_test_secret_token' });

      const searchSignals = await collectGitHubSearch(makeSource({ sourceType: 'github_search' }), env);
      expect(searchSignals).toHaveLength(1);

      const releaseSignals = await collectGitHubRelease(
        makeSource({ sourceType: 'github_release', endpoint: 'acme/agent-kit' }),
        env
      );
      expect(releaseSignals).toHaveLength(1);

      const inspected = await inspectGitHubRepo('https://github.com/acme/agent-kit', env);
      expect(inspected).not.toBeNull();
      expect(inspected?.skillMdContent).toContain('Safe read-only workspace search.');
      expect(inspected?.readme).toContain('Portable agent skill harness.');

      // 1 search + 1 release + 5 inspection calls (repo, contents, contents/skills, readme, contents/skills/SKILL.md)
      expect(capturedRequests).toHaveLength(7);
      for (const req of capturedRequests) {
        expect(req.headers.Authorization).toBe('Bearer github_pat_test_secret_token');
        expect(req.headers.Accept).toBe('application/vnd.github+json');
        expect(req.headers['X-GitHub-Api-Version']).toBe('2022-11-28');
        expect(req.headers['User-Agent']).toBe('Fathom-Radar/1.0');
      }
    } finally {
      fetchSpy.mockRestore();
    }
  });
});

describe('Daily digest auto-generation idempotency & bilingual titleZh formatting', () => {
  it('prefers titleZh / summaryZh / highlightsZh for zh-CN digests and titleEn for en digests', () => {
    const candidate: DigestCandidate = {
      itemId: 42,
      title: 'Anthropic Launches MCP Tool Sandbox',
      titleZh: 'Anthropic 发布 MCP 工具沙箱框架',
      titleEn: 'Anthropic Launches MCP Tool Sandbox',
      canonicalUrl: 'https://example.dev/mcp-sandbox',
      rawSummary: 'English raw summary.',
      sourceName: 'Anthropic Engineering',
      packCode: 'ai_agent',
      score: 93,
      verdict: 'must_read',
      oneLiner: 'Legacy summary',
      summaryZh: '为编程 Agent 提供确定性隔离沙箱与权限审计能力。',
      summaryEn: 'Deterministic sandboxing and permission auditing for coding agents.',
      highlights: ['Legacy highlight'],
      highlightsZh: ['支持 SKILL.md 细粒度权限边界'],
      highlightsEn: ['Granular SKILL.md permission boundaries'],
      securityReport: null,
      effectiveTime: '2026-12-14T08:00:00.000Z',
    };

    const zhDisplay = resolveDigestCandidateDisplay(candidate, 'zh-CN');
    expect(zhDisplay.displayTitle).toBe('Anthropic 发布 MCP 工具沙箱框架');
    expect(zhDisplay.displayOneLiner).toBe('为编程 Agent 提供确定性隔离沙箱与权限审计能力。');
    expect(zhDisplay.displayHighlights).toEqual(['支持 SKILL.md 细粒度权限边界']);

    const zhMd = buildDeterministicDigestMarkdown('2026-12-14', 24, 12, 3, [candidate], 'zh-CN');
    expect(zhMd).toContain('# Fathom 每日信号简报 — 2026-12-14');
    expect(zhMd).toContain('Anthropic 发布 MCP 工具沙箱框架');
    expect(zhMd).toContain('为编程 Agent 提供确定性隔离沙箱与权限审计能力。');
    expect(zhMd).toContain('必读精选');

    const enMd = buildDeterministicDigestMarkdown('2026-12-14', 24, 12, 3, [candidate], 'en');
    expect(enMd).toContain('# Fathom Daily Signal Digest — 2026-12-14');
    expect(enMd).toContain('Anthropic Launches MCP Tool Sandbox');
    expect(enMd).toContain('Deterministic sandboxing and permission auditing for coding agents.');
  });

  it('generates at most once per UTC day and skips cleanly when digest already exists or no analyzed items exist', async () => {
    const fixedNowMs = Date.parse('2026-12-14T11:00:00Z');
    expect(formatDigestDateUtc(fixedNowMs)).toBe('2026-12-14');

    const { db } = createTestD1({ seedSources: false });
    const env = createTestEnv({ DB: db, FATHOM_LLM_API_KEY: '' });

    // 1. No analyzed items yet -> skips cleanly without inserting
    const emptyRes = await ensureDailyDigest(env, { nowMs: fixedNowMs }, db);
    expect(emptyRes).toEqual({
      generated: false,
      reason: 'no_analyzed_items',
      digestDate: '2026-12-14',
      digest: null,
    });
    expect(
      Number((await db.prepare('SELECT COUNT(*) AS cnt FROM daily_digests').first<{ cnt: number }>())?.cnt ?? 0)
    ).toBe(0);

    await insertRow(db, 'items', {
      id: 101,
      source_id: null,
      canonical_url: 'https://github.com/acme/worktree-harness/releases/tag/v2.0.0',
      content_type: 'release',
      provenance: 'official',
      title: 'Worktree Harness v2 Released',
      author: 'acme',
      raw_summary: 'Parallel agent worktrees.',
      raw_content: '',
      metadata_json: { pack_code: 'ai_agent' },
      status: 'analyzed',
      published_at: '2026-12-14T09:00:00.000Z',
      fetched_at: '2026-12-14T09:05:00.000Z',
    });
    await insertRow(db, 'item_analyses', {
      item_id: 101,
      one_liner: '支持多 Agent 并行隔离的 Worktree 编排框架发布 v2。',
      title_zh: 'Worktree 并行编排框架发布 v2，降低多 Agent 冲突',
      title_en: 'Worktree Harness v2 Cuts Multi-Agent Conflicts',
      summary_zh: '支持多 Agent 并行隔离的 Worktree 编排框架发布 v2。',
      summary_en: 'Worktree orchestrator v2 isolates parallel coding agents cleanly.',
      highlights_zh_json: ['自动回收临时 Git Worktree'],
      highlights_en_json: ['Automatic ephemeral Git Worktree cleanup'],
      verdict: 'must_read',
      score: 91,
      highlights_json: ['自动回收临时 Git Worktree'],
      fit_scenarios: 'AI 工程团队',
      tags_json: ['worktree'],
      security_report_json: { risk_level: 'low', has_skill_md: false, findings: [] },
      model_name: 'test-model',
      analyzed_at: '2026-12-14T09:10:00.000Z',
    });

    // 2. Analyzed items exist & no digest for 2026-12-14 -> generates once using titleZh
    const firstGen = await ensureDailyDigest(env, { nowMs: fixedNowMs }, db);
    expect(firstGen.generated).toBe(true);
    expect(firstGen.reason).toBe('generated');
    expect(firstGen.digestDate).toBe('2026-12-14');
    expect(firstGen.digest?.summaryMarkdown).toContain('Worktree 并行编排框架发布 v2，降低多 Agent 冲突');
    expect(firstGen.digest?.topItems[0]?.title).toBe('Worktree 并行编排框架发布 v2，降低多 Agent 冲突');
    expect(
      Number((await db.prepare('SELECT COUNT(*) AS cnt FROM daily_digests').first<{ cnt: number }>())?.cnt ?? 0)
    ).toBe(1);

    // 3. Subsequent cron tick on the same day -> idempotent skip!
    const secondRun = await ensureDailyDigest(env, { nowMs: fixedNowMs + 1_800_000 }, db);
    expect(secondRun).toEqual({
      generated: false,
      reason: 'already_exists',
      digestDate: '2026-12-14',
      digest: null,
    });
    expect(
      Number((await db.prepare('SELECT COUNT(*) AS cnt FROM daily_digests').first<{ cnt: number }>())?.cnt ?? 0)
    ).toBe(1);

    // 4. Next UTC day (00:00 UTC == 08:00 Asia/Shanghai) -> generates a fresh digest for 2026-12-15
    const nextDayMs = Date.parse('2026-12-15T00:00:00Z');
    const nextDayGen = await ensureDailyDigest(env, { nowMs: nextDayMs }, db);
    expect(nextDayGen.generated).toBe(true);
    expect(nextDayGen.digestDate).toBe('2026-12-15');
    expect(
      Number((await db.prepare('SELECT COUNT(*) AS cnt FROM daily_digests').first<{ cnt: number }>())?.cnt ?? 0)
    ).toBe(2);
    const listed = await listDigests(env, 10);
    expect(listed).toHaveLength(2);
    expect(listed[0].digestDate).toBe('2026-12-15');

    const ask = await askAboutItem(env, 101, 'What is this project?');
    expect(ask?.modelName).toBe('extractive-fallback-v1');
    expect(ask?.answer).toContain('Worktree Harness v2 Released');
  });
});
