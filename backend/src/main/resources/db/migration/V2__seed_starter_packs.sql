-- Seed the 3 Fathom Starter Packs with curated high-signal sources

-- =============================================================================
-- Pack 1: ai_agent — AI Agent / Skill / Harness
-- =============================================================================
INSERT INTO sources (pack_code, source_type, name, endpoint, config_json, fetch_interval_min, enabled)
VALUES
    ('ai_agent', 'github_search', 'GitHub Topic: agent-skills',
     'topic:agent-skills stars:>=10',
     '{"sort":"updated","perPage":10,"defaultContentType":"skill","provenance":"github_radar"}'::jsonb, 120, TRUE),
    ('ai_agent', 'github_search', 'GitHub Topic: mcp-server',
     'topic:mcp-server stars:>=25',
     '{"sort":"updated","perPage":10,"defaultContentType":"harness","provenance":"github_radar"}'::jsonb, 120, TRUE),
    ('ai_agent', 'github_search', 'GitHub Topic: coding-agent',
     'topic:coding-agent stars:>=30',
     '{"sort":"updated","perPage":10,"defaultContentType":"agent","provenance":"github_radar"}'::jsonb, 120, TRUE),
    ('ai_agent', 'github_search', 'GitHub Topic: agent-harness',
     'topic:agent-harness stars:>=10',
     '{"sort":"updated","perPage":10,"defaultContentType":"harness","provenance":"github_radar"}'::jsonb, 120, TRUE),

    ('ai_agent', 'github_release', 'Releases: anthropics/claude-code',
     'anthropics/claude-code',
     '{"defaultContentType":"harness","provenance":"official","perPage":5}'::jsonb, 60, TRUE),
    ('ai_agent', 'github_release', 'Releases: anthropics/skills',
     'anthropics/skills',
     '{"defaultContentType":"skill","provenance":"official","perPage":5}'::jsonb, 60, TRUE),
    ('ai_agent', 'github_release', 'Releases: modelcontextprotocol/servers',
     'modelcontextprotocol/servers',
     '{"defaultContentType":"harness","provenance":"official","perPage":5}'::jsonb, 60, TRUE),
    ('ai_agent', 'github_release', 'Releases: openai/codex',
     'openai/codex',
     '{"defaultContentType":"agent","provenance":"official","perPage":5}'::jsonb, 60, TRUE),
    ('ai_agent', 'github_release', 'Releases: All-Hands-AI/OpenHands',
     'All-Hands-AI/OpenHands',
     '{"defaultContentType":"agent","provenance":"official","perPage":5}'::jsonb, 60, TRUE),
    ('ai_agent', 'github_release', 'Releases: cline/cline',
     'cline/cline',
     '{"defaultContentType":"agent","provenance":"official","perPage":5}'::jsonb, 60, TRUE),
    ('ai_agent', 'github_release', 'Releases: langchain-ai/langgraph',
     'langchain-ai/langgraph',
     '{"defaultContentType":"harness","provenance":"official","perPage":5}'::jsonb, 60, TRUE),

-- =============================================================================
-- Pack 2: ai_engineering — AI Engineering
-- =============================================================================
    ('ai_engineering', 'rss', 'Simon Willison''s Weblog',
     'https://simonwillison.net/atom/everything/',
     '{"defaultContentType":"article","provenance":"engineering_blog","maxItems":8}'::jsonb, 90, TRUE),
    ('ai_engineering', 'rss', 'Lil''Log (Lilian Weng)',
     'https://lilianweng.github.io/index.xml',
     '{"defaultContentType":"article","provenance":"engineering_blog","maxItems":6}'::jsonb, 180, TRUE),
    ('ai_engineering', 'rss', 'Hamel Husain',
     'https://hamel.dev/index.xml',
     '{"defaultContentType":"article","provenance":"engineering_blog","maxItems":6}'::jsonb, 180, TRUE),
    ('ai_engineering', 'rss', 'Eugene Yan',
     'https://eugeneyan.com/rss/',
     '{"defaultContentType":"article","provenance":"engineering_blog","maxItems":6}'::jsonb, 180, TRUE),
    ('ai_engineering', 'rss', 'Chip Huyen',
     'https://huyenchip.com/feed.xml',
     '{"defaultContentType":"article","provenance":"engineering_blog","maxItems":6}'::jsonb, 180, TRUE),
    ('ai_engineering', 'rss', 'Latent Space',
     'https://www.latent.space/feed',
     '{"defaultContentType":"article","provenance":"engineering_blog","maxItems":8}'::jsonb, 120, TRUE),
    ('ai_engineering', 'hn', 'HN AI Engineering Radar',
     'agent OR harness OR MCP OR skill OR eval OR "coding agent"',
     '{"tags":"story","minPoints":50,"hitsPerPage":12,"defaultContentType":"article","provenance":"community"}'::jsonb, 60, TRUE),

-- =============================================================================
-- Pack 3: oss_design — Show HN & OSS Design
-- =============================================================================
    ('oss_design', 'hn', 'Show HN Engineering & Tools',
     '',
     '{"tags":"show_hn","minPoints":40,"hitsPerPage":15,"defaultContentType":"repo","provenance":"community"}'::jsonb, 60, TRUE),
    ('oss_design', 'github_search', 'Fast-Growing OSS Developer Tools',
     'stars:>=150 topic:developer-tools',
     '{"sort":"updated","perPage":10,"defaultContentType":"repo","provenance":"github_radar"}'::jsonb, 180, TRUE)
ON CONFLICT (pack_code, source_type, endpoint) DO NOTHING;
