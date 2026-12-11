package dev.fathom.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableField;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import dev.fathom.typehandler.JsonbObjectListTypeHandler;

import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

@TableName(value = "study_sessions", autoResultMap = true)
public class StudySessionEntity {

    @TableId(type = IdType.AUTO)
    private Long id;

    private Long itemId;
    private String repoUrl;
    private String architectureMermaid;

    @TableField(value = "roadmap_json", typeHandler = JsonbObjectListTypeHandler.class)
    private List<Map<String, Object>> roadmapJson = new ArrayList<>();

    @TableField(value = "qa_history_json", typeHandler = JsonbObjectListTypeHandler.class)
    private List<Map<String, Object>> qaHistoryJson = new ArrayList<>();

    private String status;
    private OffsetDateTime createdAt;
    private OffsetDateTime updatedAt;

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

    public String getRepoUrl() {
        return repoUrl;
    }

    public void setRepoUrl(String repoUrl) {
        this.repoUrl = repoUrl;
    }

    public String getArchitectureMermaid() {
        return architectureMermaid;
    }

    public void setArchitectureMermaid(String architectureMermaid) {
        this.architectureMermaid = architectureMermaid;
    }

    public List<Map<String, Object>> getRoadmapJson() {
        return roadmapJson;
    }

    public void setRoadmapJson(List<Map<String, Object>> roadmapJson) {
        this.roadmapJson = roadmapJson != null ? roadmapJson : new ArrayList<>();
    }

    public List<Map<String, Object>> getQaHistoryJson() {
        return qaHistoryJson;
    }

    public void setQaHistoryJson(List<Map<String, Object>> qaHistoryJson) {
        this.qaHistoryJson = qaHistoryJson != null ? qaHistoryJson : new ArrayList<>();
    }

    public String getStatus() {
        return status;
    }

    public void setStatus(String status) {
        this.status = status;
    }

    public OffsetDateTime getCreatedAt() {
        return createdAt;
    }

    public void setCreatedAt(OffsetDateTime createdAt) {
        this.createdAt = createdAt;
    }

    public OffsetDateTime getUpdatedAt() {
        return updatedAt;
    }

    public void setUpdatedAt(OffsetDateTime updatedAt) {
        this.updatedAt = updatedAt;
    }
}
