-- Fathom V8: Tighten GitHub Topic: mcp-server star threshold from >=25 to >=150
-- Prevents low-star niche regional/domain dataset repos with a secondary MCP wrapper
-- from flooding the AI Agent / Harness radar, while keeping emerging V6 devtools radars intact.

UPDATE sources
SET endpoint   = 'topic:mcp-server stars:>=150',
    updated_at = NOW()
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
