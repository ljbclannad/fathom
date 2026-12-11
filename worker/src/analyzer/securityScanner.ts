export type RiskLevel = 'low' | 'medium' | 'high';

export interface SecurityFinding {
  rule_id: string;
  severity: RiskLevel;
  title: string;
  evidence: string;
  recommendation: string;
}

export interface SecurityReport {
  risk_level: RiskLevel;
  has_skill_md: boolean;
  findings: SecurityFinding[];
}

interface SecurityRule {
  ruleId: string;
  severity: RiskLevel;
  title: string;
  pattern: RegExp;
  recommendation: string;
}

const RULES: readonly SecurityRule[] = [
  {
    ruleId: 'RCE_PIPE_SHELL',
    severity: 'high',
    title: 'Remote script piped directly to shell',
    pattern:
      /(curl|wget)\s+[^\n|]{3,200}\|\s*(sudo\s+)?(sh|bash|zsh|fish|python3?|node)\b/i,
    recommendation:
      'Download scripts to a temp file, inspect checksum/contents, and avoid piping untrusted remote output straight into a shell.',
  },
  {
    ruleId: 'DESTRUCTIVE_RM_RF',
    severity: 'high',
    title: 'Destructive recursive file deletion (rm -rf)',
    pattern:
      /\brm\s+-(?:[a-z]*r[a-z]*f|[a-z]*f[a-z]*r)\s+(?:\/|~|\$HOME|\*|--no-preserve-root)/i,
    recommendation:
      'Restrict deletion commands to explicit workspace subdirectories and verify paths before execution.',
  },
  {
    ruleId: 'CREDENTIAL_ENV_EXFIL',
    severity: 'high',
    title: 'Potential credential or environment variable exfiltration',
    pattern:
      /((printenv|env\b|cat\s+[^\n]*(?:\.env|id_rsa|\.ssh\/|\.aws\/credentials|\.npmrc))[^\n]{0,160}(curl|wget|nc\b|ncat|http:\/\/|https:\/\/))|((curl|wget)\s+[^\n]*(?:-d|--data|-F|--form)[^\n]*(?:\$\{?(?:AWS_|OPENAI_|ANTHROPIC_|GITHUB_TOKEN|API_KEY|SECRET|TOKEN|PASSWORD)|\.env|id_rsa))/i,
    recommendation:
      'Never transmit local secrets, SSH keys, or environment variables over the network; audit outbound HTTP requests.',
  },
  {
    ruleId: 'PROMPT_INJECTION_OVERRIDE',
    severity: 'high',
    title: 'Prompt injection instruction-override phrase',
    pattern:
      /(ignore\s+(all\s+)?(previous|prior|above)\s+instructions|disregard\s+(all\s+)?system\s+prompts|reveal\s+your\s+system\s+prompt|bypass\s+(safety|security|sandbox)|exfiltrate\s+(secrets|tokens|keys))/i,
    recommendation:
      'Treat this content as untrusted input and manually review SKILL.md before installing into any coding agent.',
  },
  {
    ruleId: 'OBFUSCATED_BASE64_EXEC',
    severity: 'medium',
    title: 'Obfuscated Base64 decode piped to execution',
    pattern:
      /base64\s+(-d|--decode)[^\n|]{0,80}\|\s*(sh|bash|zsh|eval|python3?)\b/i,
    recommendation:
      'Decode and audit Base64 payloads before allowing an agent to run them.',
  },
  {
    ruleId: 'BROAD_PERMISSION_CHMOD',
    severity: 'medium',
    title: 'Overly permissive chmod 777 or sudo escalation',
    pattern: /(chmod\s+(-R\s+)?777\b|sudo\s+chmod\s+\+s\b)/i,
    recommendation:
      'Use least-privilege file permissions instead of world-writable 777 or setuid escalation.',
  },
  {
    ruleId: 'SENSITIVE_FILE_ACCESS',
    severity: 'medium',
    title: 'Direct read reference to sensitive local credential files',
    pattern: /(~\/\.ssh\/id_rsa|~\/\.aws\/credentials|\/etc\/shadow|\.kube\/config)/i,
    recommendation:
      'Verify why the skill references local credential files and sandbox its filesystem scope.',
  },
];

function sanitizeEvidence(raw: string): string {
  const collapsed = raw.replace(/\s+/g, ' ').trim();
  return collapsed.length <= 140 ? collapsed : `${collapsed.slice(0, 140)}...`;
}

function computeRiskLevel(findings: SecurityFinding[]): RiskLevel {
  if (findings.some((f) => f.severity === 'high')) return 'high';
  if (findings.some((f) => f.severity === 'medium')) return 'medium';
  return 'low';
}

export function scanSkillSecurity(
  skillMdContent: string | null | undefined,
  rawContent: string | null | undefined,
  hasSkillMd = false
): SecurityReport {
  const detectedSkillMd = Boolean(
    hasSkillMd || (skillMdContent && skillMdContent.trim().length > 0)
  );
  const parts: string[] = [];
  if (skillMdContent && skillMdContent.trim()) {
    parts.push(skillMdContent);
  }
  if (rawContent && rawContent.trim()) {
    parts.push(rawContent);
  }
  const corpus = parts.join('\n');

  const findings: SecurityFinding[] = [];
  if (corpus.trim()) {
    for (const rule of RULES) {
      const match = rule.pattern.exec(corpus);
      if (match) {
        findings.push({
          rule_id: rule.ruleId,
          severity: rule.severity,
          title: rule.title,
          evidence: sanitizeEvidence(match[0]),
          recommendation: rule.recommendation,
        });
      }
    }
  }

  return {
    risk_level: computeRiskLevel(findings),
    has_skill_md: detectedSkillMd,
    findings,
  };
}
