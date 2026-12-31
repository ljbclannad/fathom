-- Fathom D1 种子数据
-- 忠实翻译 V2 / V4 / V6 的 Starter Packs 与信源种子，并保留 V8 调整后的最新阈值。
-- 全部语句幂等，可重复执行。

-- V8 阈值校准：若历史数据中仍存在旧阈值，先原地升级，避免后续插入产生重复信源。
UPDATE sources
SET endpoint   = 'topic:mcp-server stars:>=150',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE pack_code = 'ai_agent'
  AND source_type = 'github_search'
  AND name = 'GitHub Topic: mcp-server'
  AND endpoint <> 'topic:mcp-server stars:>=150'
  AND NOT EXISTS (
      SELECT 1
      FROM sources s2
      WHERE s2.pack_code = 'ai_agent'
        AND s2.source_type = 'github_search'
        AND s2.endpoint = 'topic:mcp-server stars:>=150'
  );

-- =============================================================================
-- V2: 3 个 Starter Packs
-- =============================================================================

-- Pack 1: ai_agent — AI Agent / Skill / Harness
INSERT OR IGNORE INTO sources (pack_code, source_type, name, endpoint, config_json, fetch_interval_min, enabled)
VALUES
    ('ai_agent', 'github_search', 'GitHub Topic: agent-skills',
     'topic:agent-skills stars:>=10',
     '{"sort":"updated","perPage":10,"defaultContentType":"skill","provenance":"github_radar"}', 120, 1),
    ('ai_agent', 'github_search', 'GitHub Topic: mcp-server',
     'topic:mcp-server stars:>=150',
     '{"sort":"updated","perPage":10,"defaultContentType":"harness","provenance":"github_radar"}', 120, 1),
    ('ai_agent', 'github_search', 'GitHub Topic: coding-agent',
     'topic:coding-agent stars:>=30',
     '{"sort":"updated","perPage":10,"defaultContentType":"agent","provenance":"github_radar"}', 120, 1),
    ('ai_agent', 'github_search', 'GitHub Topic: agent-harness',
     'topic:agent-harness stars:>=10',
     '{"sort":"updated","perPage":10,"defaultContentType":"harness","provenance":"github_radar"}', 120, 1),

    ('ai_agent', 'github_release', 'Releases: anthropics/claude-code',
     'anthropics/claude-code',
     '{"defaultContentType":"harness","provenance":"official","perPage":5}', 60, 1),
    ('ai_agent', 'github_release', 'Releases: anthropics/skills',
     'anthropics/skills',
     '{"defaultContentType":"skill","provenance":"official","perPage":5}', 60, 1),
    ('ai_agent', 'github_release', 'Releases: modelcontextprotocol/servers',
     'modelcontextprotocol/servers',
     '{"defaultContentType":"harness","provenance":"official","perPage":5}', 60, 1),
    ('ai_agent', 'github_release', 'Releases: openai/codex',
     'openai/codex',
     '{"defaultContentType":"agent","provenance":"official","perPage":5}', 60, 1),
    ('ai_agent', 'github_release', 'Releases: All-Hands-AI/OpenHands',
     'All-Hands-AI/OpenHands',
     '{"defaultContentType":"agent","provenance":"official","perPage":5}', 60, 1),
    ('ai_agent', 'github_release', 'Releases: cline/cline',
     'cline/cline',
     '{"defaultContentType":"agent","provenance":"official","perPage":5}', 60, 1),
    ('ai_agent', 'github_release', 'Releases: langchain-ai/langgraph',
     'langchain-ai/langgraph',
     '{"defaultContentType":"harness","provenance":"official","perPage":5}', 60, 1),

-- Pack 2: ai_engineering — AI Engineering
    ('ai_engineering', 'rss', 'Simon Willison''s Weblog',
     'https://simonwillison.net/atom/everything/',
     '{"defaultContentType":"article","provenance":"engineering_blog","maxItems":8}', 90, 1),
    ('ai_engineering', 'rss', 'Lil''Log (Lilian Weng)',
     'https://lilianweng.github.io/index.xml',
     '{"defaultContentType":"article","provenance":"engineering_blog","maxItems":6}', 180, 1),
    ('ai_engineering', 'rss', 'Hamel Husain',
     'https://hamel.dev/index.xml',
     '{"defaultContentType":"article","provenance":"engineering_blog","maxItems":6}', 180, 1),
    ('ai_engineering', 'rss', 'Eugene Yan',
     'https://eugeneyan.com/rss/',
     '{"defaultContentType":"article","provenance":"engineering_blog","maxItems":6}', 180, 1),
    ('ai_engineering', 'rss', 'Chip Huyen',
     'https://huyenchip.com/feed.xml',
     '{"defaultContentType":"article","provenance":"engineering_blog","maxItems":6}', 180, 1),
    ('ai_engineering', 'rss', 'Latent Space',
     'https://www.latent.space/feed',
     '{"defaultContentType":"article","provenance":"engineering_blog","maxItems":8}', 120, 1),
    ('ai_engineering', 'hn', 'HN AI Engineering Radar',
     'agent OR harness OR MCP OR skill OR eval OR "coding agent"',
     '{"tags":"story","minPoints":50,"hitsPerPage":12,"defaultContentType":"article","provenance":"community"}', 60, 1),

-- Pack 3: oss_design — Show HN & OSS Design
    ('oss_design', 'hn', 'Show HN Engineering & Tools',
     '',
     '{"tags":"show_hn","minPoints":40,"hitsPerPage":15,"defaultContentType":"repo","provenance":"community"}', 60, 1),
    ('oss_design', 'github_search', 'Fast-Growing OSS Developer Tools',
     'stars:>=150 topic:developer-tools',
     '{"sort":"updated","perPage":10,"defaultContentType":"repo","provenance":"github_radar"}', 180, 1);

-- =============================================================================
-- V4: Hugging Face Daily Papers + 前沿 AI 实验室官方信源
-- =============================================================================
INSERT OR IGNORE INTO sources (pack_code, source_type, name, endpoint, config_json, fetch_interval_min, enabled)
VALUES
    -- Hugging Face (Official Blog + Daily Papers API)
    ('ai_engineering', 'rss', 'Hugging Face Official Blog',
     'https://huggingface.co/blog/feed.xml',
     '{"defaultContentType":"article","provenance":"official","maxItems":8}', 120, 1),
    ('ai_engineering', 'hf_papers', 'Hugging Face Daily Papers (Upvotes >= 30)',
     'https://huggingface.co/api/daily_papers',
     '{"minUpvotes":30,"maxItems":10,"defaultContentType":"article","provenance":"community"}', 180, 1),

    -- Google DeepMind / Gemini / Google Research
    ('ai_engineering', 'rss', 'Google DeepMind Blog',
     'https://deepmind.google/blog/rss.xml',
     '{"defaultContentType":"article","provenance":"official","maxItems":8}', 180, 1),
    ('ai_engineering', 'rss', 'Google Developers AI / Gemini Blog',
     'https://developers.googleblog.com/rss/',
     '{"defaultContentType":"article","provenance":"official","maxItems":8}', 180, 1),
    ('ai_engineering', 'rss', 'Google Research Blog',
     'https://research.google/blog/rss/',
     '{"defaultContentType":"article","provenance":"official","maxItems":6}', 240, 1),
    ('ai_agent', 'github_release', 'Releases: google-gemini/gemini-cli',
     'google-gemini/gemini-cli',
     '{"defaultContentType":"agent","provenance":"official","perPage":5}', 60, 1),
    ('ai_agent', 'github_release', 'Releases: google/adk-python',
     'google/adk-python',
     '{"defaultContentType":"harness","provenance":"official","perPage":5}', 60, 1),

    -- OpenAI / Codex
    ('ai_engineering', 'rss', 'OpenAI News & Research',
     'https://openai.com/news/rss.xml',
     '{"defaultContentType":"article","provenance":"official","maxItems":8}', 120, 1),
    ('ai_agent', 'github_release', 'Releases: openai/openai-agents-python',
     'openai/openai-agents-python',
     '{"defaultContentType":"harness","provenance":"official","perPage":5}', 60, 1),

    -- Anthropic / Claude
    ('ai_engineering', 'web_index', 'Anthropic Engineering',
     'https://www.anthropic.com/engineering',
     '{"defaultContentType":"article","provenance":"official","maxItems":10,"linkPrefixes":["/research/","/engineering/"],"excludePrefixes":["/research/team/"]}', 180, 1),
    ('ai_agent', 'github_release', 'Releases: anthropics/claude-agent-sdk-python',
     'anthropics/claude-agent-sdk-python',
     '{"defaultContentType":"harness","provenance":"official","perPage":5}', 60, 1),
    ('ai_engineering', 'github_search', 'Anthropic Official Repos & Cookbooks',
     'org:anthropics stars:>=50',
     '{"sort":"updated","perPage":8,"defaultContentType":"repo","provenance":"official"}', 180, 1),

    -- DeepSeek
    ('ai_engineering', 'github_search', 'DeepSeek Official Repos & Tech Reports',
     'org:deepseek-ai',
     '{"sort":"updated","perPage":10,"defaultContentType":"repo","provenance":"official"}', 180, 1),

    -- Qwen
    ('ai_engineering', 'github_search', 'Qwen Official Repos & Tech Reports',
     'org:QwenLM stars:>=100',
     '{"sort":"updated","perPage":8,"defaultContentType":"repo","provenance":"official"}', 180, 1);

-- =============================================================================
-- V6: AI DevTools、多 Agent 工作区与 Git Worktree 雷达
-- =============================================================================
INSERT OR IGNORE INTO sources (pack_code, source_type, name, endpoint, config_json, fetch_interval_min, enabled)
VALUES
    -- Early Show HN AI DevTools & Workspaces
    ('oss_design', 'hn', 'Show HN: Git Worktree & Agent Workspaces',
     'worktree',
     '{"tags":"show_hn","minPoints":15,"hitsPerPage":12,"defaultContentType":"repo","provenance":"community"}', 60, 1),
    ('oss_design', 'hn', 'Show HN: Coding Agents & Sandboxes',
     'coding agent',
     '{"tags":"show_hn","minPoints":15,"hitsPerPage":12,"defaultContentType":"repo","provenance":"community"}', 60, 1),
    ('oss_design', 'hn', 'Show HN: Claude Code Ecosystem & Tools',
     'claude code',
     '{"tags":"show_hn","minPoints":15,"hitsPerPage":12,"defaultContentType":"repo","provenance":"community"}', 60, 1),
    ('oss_design', 'hn', 'Show HN: Terminal & Multi-Agent Orchestrators',
     'terminal agent',
     '{"tags":"show_hn","minPoints":15,"hitsPerPage":12,"defaultContentType":"repo","provenance":"community"}', 90, 1),

    -- GitHub Full-Text Keyword Radars
    ('ai_agent', 'github_search', 'GitHub Radar: Worktree Coding Agents',
     'worktree agent stars:>=20',
     '{"sort":"updated","perPage":10,"defaultContentType":"agent","provenance":"github_radar"}', 120, 1),
    ('ai_agent', 'github_search', 'GitHub Radar: Agent Orchestrators',
     '"agent orchestrator" stars:>=25',
     '{"sort":"updated","perPage":10,"defaultContentType":"harness","provenance":"github_radar"}', 120, 1),
    ('ai_agent', 'github_search', 'GitHub Radar: Multi-Agent Coding & Worktrees',
     '"multi-agent" "coding" worktree OR orchestrator stars:>=25',
     '{"sort":"updated","perPage":10,"defaultContentType":"harness","provenance":"github_radar"}', 120, 1),
    ('ai_agent', 'github_search', 'GitHub Radar: Claude Code & Codex Workspaces / TUIs',
     '"claude code" OR codex tui OR workspace OR desktop stars:>=25',
     '{"sort":"updated","perPage":10,"defaultContentType":"agent","provenance":"github_radar"}', 120, 1),

    -- Lobsters Hardcore DevTools & AI RSS
    ('ai_engineering', 'rss', 'Lobsters: AI & LLMs',
     'https://lobste.rs/t/ai.rss',
     '{"defaultContentType":"article","provenance":"community","maxItems":10}', 120, 1),
    ('oss_design', 'rss', 'Lobsters: Show (Indie DevTools & Projects)',
     'https://lobste.rs/t/show.rss',
     '{"defaultContentType":"repo","provenance":"community","maxItems":10}', 120, 1),
    ('oss_design', 'rss', 'Lobsters: Editors & IDEs',
     'https://lobste.rs/t/editors.rss',
     '{"defaultContentType":"article","provenance":"community","maxItems":8}', 180, 1),
    ('oss_design', 'rss', 'Lobsters: Programming & Systems',
     'https://lobste.rs/t/programming.rss',
     '{"defaultContentType":"article","provenance":"community","maxItems":10}', 120, 1),

    -- Direct Emerging AI Coding Workspaces & Multi-Agent Orchestrators (GitHub Releases)
    ('ai_agent', 'github_release', 'Releases: stablyai/orca',
     'stablyai/orca',
     '{"defaultContentType":"harness","provenance":"official","perPage":5}', 60, 1),
    ('ai_agent', 'github_release', 'Releases: getpaseo/paseo',
     'getpaseo/paseo',
     '{"defaultContentType":"harness","provenance":"official","perPage":5}', 60, 1),
    ('ai_agent', 'github_release', 'Releases: ParadevAI/Paradev',
     'ParadevAI/Paradev',
     '{"defaultContentType":"harness","provenance":"official","perPage":5}', 60, 1),
    ('ai_agent', 'github_release', 'Releases: anomalyco/opencode',
     'anomalyco/opencode',
     '{"defaultContentType":"agent","provenance":"official","perPage":5}', 60, 1),
    ('ai_agent', 'github_release', 'Releases: Aider-AI/aider',
     'Aider-AI/aider',
     '{"defaultContentType":"agent","provenance":"official","perPage":5}', 120, 1),
    ('ai_agent', 'github_release', 'Releases: BloopAI/vibe-kanban',
     'BloopAI/vibe-kanban',
     '{"defaultContentType":"harness","provenance":"official","perPage":5}', 60, 1),
    ('ai_agent', 'github_release', 'Releases: max-sixty/worktrunk',
     'max-sixty/worktrunk',
     '{"defaultContentType":"harness","provenance":"official","perPage":5}', 120, 1),
    ('ai_agent', 'github_release', 'Releases: smtg-ai/claude-squad',
     'smtg-ai/claude-squad',
     '{"defaultContentType":"harness","provenance":"official","perPage":5}', 120, 1);

-- =============================================================================
-- V5: 内置本地管理员账号
-- =============================================================================
INSERT OR IGNORE INTO users (username, display_name, role)
VALUES ('admin', 'Admin', 'ADMIN');
