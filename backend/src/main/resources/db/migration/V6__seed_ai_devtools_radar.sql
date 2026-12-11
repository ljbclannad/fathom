-- Seed AI DevTools, Multi-Agent Workspaces, and Git-Worktree Radar Sources
-- All endpoints and API queries live-verified before seeding; idempotent via ON CONFLICT DO NOTHING.

INSERT INTO sources (pack_code, source_type, name, endpoint, config_json, fetch_interval_min, enabled)
VALUES
    -- =========================================================================
    -- Early Show HN AI DevTools & Workspaces (focused queries; HN Algolia treats spaces as AND)
    -- =========================================================================
    ('oss_design', 'hn', 'Show HN: Git Worktree & Agent Workspaces',
     'worktree',
     '{"tags":"show_hn","minPoints":15,"hitsPerPage":12,"defaultContentType":"repo","provenance":"community"}'::jsonb, 60, TRUE),
    ('oss_design', 'hn', 'Show HN: Coding Agents & Sandboxes',
     'coding agent',
     '{"tags":"show_hn","minPoints":15,"hitsPerPage":12,"defaultContentType":"repo","provenance":"community"}'::jsonb, 60, TRUE),
    ('oss_design', 'hn', 'Show HN: Claude Code Ecosystem & Tools',
     'claude code',
     '{"tags":"show_hn","minPoints":15,"hitsPerPage":12,"defaultContentType":"repo","provenance":"community"}'::jsonb, 60, TRUE),
    ('oss_design', 'hn', 'Show HN: Terminal & Multi-Agent Orchestrators',
     'terminal agent',
     '{"tags":"show_hn","minPoints":15,"hitsPerPage":12,"defaultContentType":"repo","provenance":"community"}'::jsonb, 90, TRUE),

    -- =========================================================================
    -- GitHub Full-Text Keyword Radars (no topic: filter — catches emerging repos early)
    -- =========================================================================
    ('ai_agent', 'github_search', 'GitHub Radar: Worktree Coding Agents',
     'worktree agent stars:>=20',
     '{"sort":"updated","perPage":10,"defaultContentType":"agent","provenance":"github_radar"}'::jsonb, 120, TRUE),
    ('ai_agent', 'github_search', 'GitHub Radar: Agent Orchestrators',
     '"agent orchestrator" stars:>=25',
     '{"sort":"updated","perPage":10,"defaultContentType":"harness","provenance":"github_radar"}'::jsonb, 120, TRUE),
    ('ai_agent', 'github_search', 'GitHub Radar: Multi-Agent Coding & Worktrees',
     '"multi-agent" "coding" worktree OR orchestrator stars:>=25',
     '{"sort":"updated","perPage":10,"defaultContentType":"harness","provenance":"github_radar"}'::jsonb, 120, TRUE),
    ('ai_agent', 'github_search', 'GitHub Radar: Claude Code & Codex Workspaces / TUIs',
     '"claude code" OR codex tui OR workspace OR desktop stars:>=25',
     '{"sort":"updated","perPage":10,"defaultContentType":"agent","provenance":"github_radar"}'::jsonb, 120, TRUE),

    -- =========================================================================
    -- Lobsters Hardcore DevTools & AI RSS (active RSS 2.0 feeds)
    -- =========================================================================
    ('ai_engineering', 'rss', 'Lobsters: AI & LLMs',
     'https://lobste.rs/t/ai.rss',
     '{"defaultContentType":"article","provenance":"community","maxItems":10}'::jsonb, 120, TRUE),
    ('oss_design', 'rss', 'Lobsters: Show (Indie DevTools & Projects)',
     'https://lobste.rs/t/show.rss',
     '{"defaultContentType":"repo","provenance":"community","maxItems":10}'::jsonb, 120, TRUE),
    ('oss_design', 'rss', 'Lobsters: Editors & IDEs',
     'https://lobste.rs/t/editors.rss',
     '{"defaultContentType":"article","provenance":"community","maxItems":8}'::jsonb, 180, TRUE),
    ('oss_design', 'rss', 'Lobsters: Programming & Systems',
     'https://lobste.rs/t/programming.rss',
     '{"defaultContentType":"article","provenance":"community","maxItems":10}'::jsonb, 120, TRUE),

    -- =========================================================================
    -- Direct Emerging AI Coding Workspaces & Multi-Agent Orchestrators (GitHub Releases)
    -- =========================================================================
    ('ai_agent', 'github_release', 'Releases: stablyai/orca',
     'stablyai/orca',
     '{"defaultContentType":"harness","provenance":"official","perPage":5}'::jsonb, 60, TRUE),
    ('ai_agent', 'github_release', 'Releases: getpaseo/paseo',
     'getpaseo/paseo',
     '{"defaultContentType":"harness","provenance":"official","perPage":5}'::jsonb, 60, TRUE),
    ('ai_agent', 'github_release', 'Releases: ParadevAI/Paradev',
     'ParadevAI/Paradev',
     '{"defaultContentType":"harness","provenance":"official","perPage":5}'::jsonb, 60, TRUE),
    ('ai_agent', 'github_release', 'Releases: anomalyco/opencode',
     'anomalyco/opencode',
     '{"defaultContentType":"agent","provenance":"official","perPage":5}'::jsonb, 60, TRUE),
    ('ai_agent', 'github_release', 'Releases: Aider-AI/aider',
     'Aider-AI/aider',
     '{"defaultContentType":"agent","provenance":"official","perPage":5}'::jsonb, 120, TRUE),
    ('ai_agent', 'github_release', 'Releases: BloopAI/vibe-kanban',
     'BloopAI/vibe-kanban',
     '{"defaultContentType":"harness","provenance":"official","perPage":5}'::jsonb, 60, TRUE),
    ('ai_agent', 'github_release', 'Releases: max-sixty/worktrunk',
     'max-sixty/worktrunk',
     '{"defaultContentType":"harness","provenance":"official","perPage":5}'::jsonb, 120, TRUE),
    ('ai_agent', 'github_release', 'Releases: smtg-ai/claude-squad',
     'smtg-ai/claude-squad',
     '{"defaultContentType":"harness","provenance":"official","perPage":5}'::jsonb, 120, TRUE)
ON CONFLICT (pack_code, source_type, endpoint) DO NOTHING;
