package dev.fathom.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableField;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import dev.fathom.typehandler.JsonbObjectListTypeHandler;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

@TableName(value = "daily_digests", autoResultMap = true)
public class DailyDigestEntity {

    @TableId(type = IdType.AUTO)
    private Long id;

    private LocalDate digestDate;
    private String title;
    private String summaryMarkdown;
    private Integer itemCount;
    private Integer mustReadCount;

    @TableField(value = "top_items_json", typeHandler = JsonbObjectListTypeHandler.class)
    private List<Map<String, Object>> topItemsJson = new ArrayList<>();

    private OffsetDateTime pushedAt;
    private OffsetDateTime createdAt;

    public Long getId() {
        return id;
    }

    public void setId(Long id) {
        this.id = id;
    }

    public LocalDate getDigestDate() {
        return digestDate;
    }

    public void setDigestDate(LocalDate digestDate) {
        this.digestDate = digestDate;
    }

    public String getTitle() {
        return title;
    }

    public void setTitle(String title) {
        this.title = title;
    }

    public String getSummaryMarkdown() {
        return summaryMarkdown;
    }

    public void setSummaryMarkdown(String summaryMarkdown) {
        this.summaryMarkdown = summaryMarkdown;
    }

    public Integer getItemCount() {
        return itemCount;
    }

    public void setItemCount(Integer itemCount) {
        this.itemCount = itemCount;
    }

    public Integer getMustReadCount() {
        return mustReadCount;
    }

    public void setMustReadCount(Integer mustReadCount) {
        this.mustReadCount = mustReadCount;
    }

    public List<Map<String, Object>> getTopItemsJson() {
        return topItemsJson;
    }

    public void setTopItemsJson(List<Map<String, Object>> topItemsJson) {
        this.topItemsJson = topItemsJson != null ? topItemsJson : new ArrayList<>();
    }

    public OffsetDateTime getPushedAt() {
        return pushedAt;
    }

    public void setPushedAt(OffsetDateTime pushedAt) {
        this.pushedAt = pushedAt;
    }

    public OffsetDateTime getCreatedAt() {
        return createdAt;
    }

    public void setCreatedAt(OffsetDateTime createdAt) {
        this.createdAt = createdAt;
    }
}
