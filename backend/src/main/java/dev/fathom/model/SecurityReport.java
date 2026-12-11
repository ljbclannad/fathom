package dev.fathom.model;

import com.fasterxml.jackson.annotation.JsonAlias;
import com.fasterxml.jackson.annotation.JsonProperty;

import java.util.ArrayList;
import java.util.List;

public class SecurityReport {

    @JsonProperty("risk_level")
    @JsonAlias({"riskLevel", "risk_level"})
    private String riskLevel = "low";

    @JsonProperty("has_skill_md")
    @JsonAlias({"hasSkillMd", "has_skill_md"})
    private boolean hasSkillMd = false;

    @JsonProperty("findings")
    private List<SecurityFinding> findings = new ArrayList<>();

    public SecurityReport() {
    }

    public SecurityReport(String riskLevel, boolean hasSkillMd, List<SecurityFinding> findings) {
        this.riskLevel = riskLevel;
        this.hasSkillMd = hasSkillMd;
        this.findings = findings != null ? findings : new ArrayList<>();
    }

    public String getRiskLevel() {
        return riskLevel;
    }

    public void setRiskLevel(String riskLevel) {
        this.riskLevel = riskLevel;
    }

    public boolean isHasSkillMd() {
        return hasSkillMd;
    }

    public void setHasSkillMd(boolean hasSkillMd) {
        this.hasSkillMd = hasSkillMd;
    }

    public List<SecurityFinding> getFindings() {
        return findings;
    }

    public void setFindings(List<SecurityFinding> findings) {
        this.findings = findings != null ? findings : new ArrayList<>();
    }

    public static class SecurityFinding {
        @JsonProperty("rule_id")
        @JsonAlias({"ruleId", "rule_id"})
        private String ruleId;

        private String severity;
        private String title;
        private String evidence;
        private String recommendation;

        public SecurityFinding() {
        }

        public SecurityFinding(String ruleId, String severity, String title, String evidence, String recommendation) {
            this.ruleId = ruleId;
            this.severity = severity;
            this.title = title;
            this.evidence = evidence;
            this.recommendation = recommendation;
        }

        public String getRuleId() {
            return ruleId;
        }

        public void setRuleId(String ruleId) {
            this.ruleId = ruleId;
        }

        public String getSeverity() {
            return severity;
        }

        public void setSeverity(String severity) {
            this.severity = severity;
        }

        public String getTitle() {
            return title;
        }

        public void setTitle(String title) {
            this.title = title;
        }

        public String getEvidence() {
            return evidence;
        }

        public void setEvidence(String evidence) {
            this.evidence = evidence;
        }

        public String getRecommendation() {
            return recommendation;
        }

        public void setRecommendation(String recommendation) {
            this.recommendation = recommendation;
        }
    }
}
