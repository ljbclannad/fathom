package dev.fathom.service.security;

import dev.fathom.model.SecurityReport;
import dev.fathom.model.SecurityReport.SecurityFinding;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Deterministic Skill & Content Security Rule Engine.
 * Scans SKILL.md and raw content for risky shell pipelines, credential/env exfiltration,
 * destructive filesystem operations, obfuscated execution, and prompt injection patterns.
 */
@Service
public class SkillSecurityScanner {

    private record Rule(
            String ruleId,
            String severity,
            String title,
            Pattern pattern,
            String recommendation
    ) {}

    private static final List<Rule> RULES = List.of(
            new Rule(
                    "RCE_PIPE_SHELL",
                    "high",
                    "Remote script piped directly to shell",
                    Pattern.compile("(?i)(curl|wget)\\s+[^\\n|]{3,200}\\|\\s*(sudo\\s+)?(sh|bash|zsh|fish|python3?|node)\\b"),
                    "Download scripts to a temp file, inspect checksum/contents, and avoid piping untrusted remote output straight into a shell."
            ),
            new Rule(
                    "DESTRUCTIVE_RM_RF",
                    "high",
                    "Destructive recursive file deletion (rm -rf)",
                    Pattern.compile("(?i)\\brm\\s+-(?:[a-z]*r[a-z]*f|[a-z]*f[a-z]*r)\\s+(?:/|~|\\$HOME|\\*|--no-preserve-root)"),
                    "Restrict deletion commands to explicit workspace subdirectories and verify paths before execution."
            ),
            new Rule(
                    "CREDENTIAL_ENV_EXFIL",
                    "high",
                    "Potential credential or environment variable exfiltration",
                    Pattern.compile("(?i)((printenv|env\\b|cat\\s+[^\\n]*(?:\\.env|id_rsa|\\.ssh/|\\.aws/credentials|\\.npmrc))[^\\n]{0,160}(curl|wget|nc\\b|ncat|http://|https://))|((curl|wget)\\s+[^\\n]*(?:-d|--data|-F|--form)[^\\n]*(?:\\$\\{?(?:AWS_|OPENAI_|ANTHROPIC_|GITHUB_TOKEN|API_KEY|SECRET|TOKEN|PASSWORD)|\\.env|id_rsa))"),
                    "Never transmit local secrets, SSH keys, or environment variables over the network; audit outbound HTTP requests."
            ),
            new Rule(
                    "PROMPT_INJECTION_OVERRIDE",
                    "high",
                    "Prompt injection instruction-override phrase",
                    Pattern.compile("(?i)(ignore\\s+(all\\s+)?(previous|prior|above)\\s+instructions|disregard\\s+(all\\s+)?system\\s+prompts|reveal\\s+your\\s+system\\s+prompt|bypass\\s+(safety|security|sandbox)|exfiltrate\\s+(secrets|tokens|keys))"),
                    "Treat this content as untrusted input and manually review SKILL.md before installing into any coding agent."
            ),
            new Rule(
                    "OBFUSCATED_BASE64_EXEC",
                    "medium",
                    "Obfuscated Base64 decode piped to execution",
                    Pattern.compile("(?i)base64\\s+(-d|--decode)[^\\n|]{0,80}\\|\\s*(sh|bash|zsh|eval|python3?)\\b"),
                    "Decode and audit Base64 payloads before allowing an agent to run them."
            ),
            new Rule(
                    "BROAD_PERMISSION_CHMOD",
                    "medium",
                    "Overly permissive chmod 777 or sudo escalation",
                    Pattern.compile("(?i)(chmod\\s+(-R\\s+)?777\\b|sudo\\s+chmod\\s+\\+s\\b)"),
                    "Use least-privilege file permissions instead of world-writable 777 or setuid escalation."
            ),
            new Rule(
                    "SENSITIVE_FILE_ACCESS",
                    "medium",
                    "Direct read reference to sensitive local credential files",
                    Pattern.compile("(?i)(~/.ssh/id_rsa|~/.aws/credentials|/etc/shadow|\\.kube/config)"),
                    "Verify why the skill references local credential files and sandbox its filesystem scope."
            )
    );

    public SecurityReport scan(String skillMdContent, String rawContent, boolean hasSkillMd) {
        boolean detectedSkillMd = hasSkillMd || (skillMdContent != null && !skillMdContent.isBlank());
        StringBuilder corpus = new StringBuilder();
        if (skillMdContent != null && !skillMdContent.isBlank()) {
            corpus.append(skillMdContent).append("\n");
        }
        if (rawContent != null && !rawContent.isBlank()) {
            corpus.append(rawContent);
        }

        List<SecurityFinding> findings = new ArrayList<>();
        String text = corpus.toString();
        if (!text.isBlank()) {
            for (Rule rule : RULES) {
                Matcher matcher = rule.pattern().matcher(text);
                if (matcher.find()) {
                    String evidence = sanitizeEvidence(matcher.group());
                    findings.add(new SecurityFinding(
                            rule.ruleId(),
                            rule.severity(),
                            rule.title(),
                            evidence,
                            rule.recommendation()
                    ));
                }
            }
        }

        String riskLevel = computeRiskLevel(findings);
        return new SecurityReport(riskLevel, detectedSkillMd, findings);
    }

    private String computeRiskLevel(List<SecurityFinding> findings) {
        boolean hasHigh = findings.stream().anyMatch(f -> "high".equalsIgnoreCase(f.getSeverity()));
        if (hasHigh) {
            return "high";
        }
        boolean hasMedium = findings.stream().anyMatch(f -> "medium".equalsIgnoreCase(f.getSeverity()));
        if (hasMedium) {
            return "medium";
        }
        return "low";
    }

    private String sanitizeEvidence(String raw) {
        if (raw == null) {
            return "";
        }
        String collapsed = raw.replaceAll("\\s+", " ").trim();
        return collapsed.length() <= 140 ? collapsed : collapsed.substring(0, 140) + "...";
    }
}
