-- Seed Hugging Face Daily Papers + Frontier AI Lab Official Technical Sources
-- All endpoints verified live before seeding; idempotent via ON CONFLICT DO NOTHING.

INSERT INTO sources (pack_code, source_type, name, endpoint, config_json, fetch_interval_min, enabled)
VALUES
    -- =========================================================================
    -- Hugging Face (Official Blog + Daily Papers API)
    -- =========================================================================
    ('ai_engineering', 'rss', 'Hugging Face Official Blog',
     'https://huggingface.co/blog/feed.xml',
     '{"defaultContentType":"article","provenance":"official","maxItems":8}'::jsonb, 120, TRUE),
    ('ai_engineering', 'hf_papers', 'Hugging Face Daily Papers (Upvotes >= 30)',
     'https://huggingface.co/api/daily_papers',
     '{"minUpvotes":30,"maxItems":10,"defaultContentType":"article","provenance":"community"}'::jsonb, 180, TRUE),

    -- =========================================================================
    -- Google DeepMind / Gemini / Google Research
    -- =========================================================================
    ('ai_engineering', 'rss', 'Google DeepMind Blog',
     'https://deepmind.google/blog/rss.xml',
     '{"defaultContentType":"article","provenance":"official","maxItems":8}'::jsonb, 180, TRUE),
    ('ai_engineering', 'rss', 'Google Developers AI / Gemini Blog',
     'https://developers.googleblog.com/rss/',
     '{"defaultContentType":"article","provenance":"official","maxItems":8}'::jsonb, 180, TRUE),
    ('ai_engineering', 'rss', 'Google Research Blog',
     'https://research.google/blog/rss/',
     '{"defaultContentType":"article","provenance":"official","maxItems":6}'::jsonb, 240, TRUE),
    ('ai_agent', 'github_release', 'Releases: google-gemini/gemini-cli',
     'google-gemini/gemini-cli',
     '{"defaultContentType":"agent","provenance":"official","perPage":5}'::jsonb, 60, TRUE),
    ('ai_agent', 'github_release', 'Releases: google/adk-python',
     'google/adk-python',
     '{"defaultContentType":"harness","provenance":"official","perPage":5}'::jsonb, 60, TRUE),

    -- =========================================================================
    -- OpenAI / Codex
    -- =========================================================================
    ('ai_engineering', 'rss', 'OpenAI News & Research',
     'https://openai.com/news/rss.xml',
     '{"defaultContentType":"article","provenance":"official","maxItems":8}'::jsonb, 120, TRUE),
    ('ai_agent', 'github_release', 'Releases: openai/openai-agents-python',
     'openai/openai-agents-python',
     '{"defaultContentType":"harness","provenance":"official","perPage":5}'::jsonb, 60, TRUE),

    -- =========================================================================
    -- Anthropic / Claude
    -- =========================================================================
    ('ai_engineering', 'web_index', 'Anthropic Engineering',
     'https://www.anthropic.com/engineering',
     '{"defaultContentType":"article","provenance":"official","maxItems":10,"linkPrefixes":["/research/","/engineering/"],"excludePrefixes":["/research/team/"]}'::jsonb, 180, TRUE),
    ('ai_agent', 'github_release', 'Releases: anthropics/claude-agent-sdk-python',
     'anthropics/claude-agent-sdk-python',
     '{"defaultContentType":"harness","provenance":"official","perPage":5}'::jsonb, 60, TRUE),
    ('ai_engineering', 'github_search', 'Anthropic Official Repos & Cookbooks',
     'org:anthropics stars:>=50',
     '{"sort":"updated","perPage":8,"defaultContentType":"repo","provenance":"official"}'::jsonb, 180, TRUE),

    -- =========================================================================
    -- DeepSeek
    -- =========================================================================
    ('ai_engineering', 'github_search', 'DeepSeek Official Repos & Tech Reports',
     'org:deepseek-ai',
     '{"sort":"updated","perPage":10,"defaultContentType":"repo","provenance":"official"}'::jsonb, 180, TRUE),

    -- =========================================================================
    -- Qwen
    -- =========================================================================
    ('ai_engineering', 'github_search', 'Qwen Official Repos & Tech Reports',
     'org:QwenLM stars:>=100',
     '{"sort":"updated","perPage":8,"defaultContentType":"repo","provenance":"official"}'::jsonb, 180, TRUE)
ON CONFLICT (pack_code, source_type, endpoint) DO NOTHING;
