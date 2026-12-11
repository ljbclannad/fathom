package dev.fathom.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableField;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import dev.fathom.model.SecurityReport;
import dev.fathom.typehandler.JsonbSecurityReportTypeHandler;
import dev.fathom.typehandler.JsonbStringListTypeHandler;

import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;

@TableName(value = "item_analyses", autoResultMap = true)
public class ItemAnalysisEntity {

    @TableId(type = IdType.AUTO)
    private Long id;

    private Long itemId;
    private String oneLiner;
    private String verdict;
    private Integer score;

    @TableField(value = "highlights_json", typeHandler = JsonbStringListTypeHandler.class)
    private List<String> highlightsJson = new ArrayList<>();

    private String fitScenarios;

    @TableField(value = "tags_json", typeHandler = JsonbStringListTypeHandler.class)
    private List<String> tagsJson = new ArrayList<>();

    @TableField(value = "security_report_json", typeHandler = JsonbSecurityReportTypeHandler.class)
    private SecurityReport securityReportJson = new SecurityReport();

    private String modelName;
    private OffsetDateTime analyzedAt;

    public Long getId() {
        return id;
    }

    public void setId(Long id) {
        this.id = id;
    }

    public Long getItemId() {
        return itemId;
    }

    public void setItemId(Long itemId) {
        this.itemId = itemId;
    }

    public String getOneLiner() {
        return oneLiner;
    }

    public void setOneLiner(String oneLiner) {
        this.oneLiner = oneLiner;
    }

    public String getVerdict() {
        return verdict;
    }

    public void setVerdict(String verdict) {
        this.verdict = verdict;
    }

    public Integer getScore() {
        return score;
    }

    public void setScore(Integer score) {
        this.score = score;
    }

    public List<String> getHighlightsJson() {
        return highlightsJson;
    }

    public void setHighlightsJson(List<String> highlightsJson) {
        this.highlightsJson = highlightsJson != null ? highlightsJson : new ArrayList<>();
    }

    public String getFitScenarios() {
        return fitScenarios;
    }

    public void setFitScenarios(String fitScenarios) {
        this.fitScenarios = fitScenarios;
    }

    public List<String> getTagsJson() {
        return tagsJson;
    }

    public void setTagsJson(List<String> tagsJson) {
        this.tagsJson = tagsJson != null ? tagsJson : new ArrayList<>();
    }

    public SecurityReport getSecurityReportJson() {
        return securityReportJson;
    }

    public void setSecurityReportJson(SecurityReport securityReportJson) {
        this.securityReportJson = securityReportJson != null ? securityReportJson : new SecurityReport();
    }

    public String getModelName() {
        return modelName;
    }

    public void setModelName(String modelName) {
        this.modelName = modelName;
    }

    public OffsetDateTime getAnalyzedAt() {
        return analyzedAt;
    }

    public void setAnalyzedAt(OffsetDateTime analyzedAt) {
        this.analyzedAt = analyzedAt;
    }
}
