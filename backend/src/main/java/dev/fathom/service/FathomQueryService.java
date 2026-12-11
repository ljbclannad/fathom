package dev.fathom.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import dev.fathom.dto.ApiDtos;
import dev.fathom.dto.ApiDtos.*;
import dev.fathom.entity.ItemAnalysisEntity;
import dev.fathom.entity.ItemEntity;
import dev.fathom.entity.SourceEntity;
import dev.fathom.entity.UserNoteEntity;
import dev.fathom.mapper.ItemAnalysisMapper;
import dev.fathom.mapper.ItemMapper;
import dev.fathom.mapper.SourceMapper;
import dev.fathom.mapper.UserNoteMapper;
import dev.fathom.model.SecurityReport;
import org.springframework.stereotype.Service;

import java.time.OffsetDateTime;
import java.util.*;
import java.util.function.Function;
import java.util.stream.Collectors;

@Service
public class FathomQueryService {

    public static final Map<String, String[]> PACK_CATALOG = new LinkedHashMap<>();

    static {
        PACK_CATALOG.put("ai_agent", new String[]{
                "AI Agent / Skill / Harness",
                "Portable SKILL.md modules, MCP servers, coding agents, and execution harnesses."
        });
        PACK_CATALOG.put("ai_engineering", new String[]{
                "AI Engineering",
                "Production LLM engineering blogs, evals, context budgets, and high-signal HN threads."
        });
        PACK_CATALOG.put("oss_design", new String[]{
                "Show HN & OSS Design",
                "Crafted developer tools, Show HN launches, and fast-growing open-source architectures."
        });
    }

    private final SourceMapper sourceMapper;
    private final ItemMapper itemMapper;
    private final ItemAnalysisMapper analysisMapper;
    private final UserNoteMapper noteMapper;

    public FathomQueryService(SourceMapper sourceMapper,
                              ItemMapper itemMapper,
                              ItemAnalysisMapper analysisMapper,
                              UserNoteMapper noteMapper) {
        this.sourceMapper = sourceMapper;
        this.itemMapper = itemMapper;
        this.analysisMapper = analysisMapper;
        this.noteMapper = noteMapper;
    }

    public List<ItemCardDto> listFeed(String packCode,
                                      String contentType,
                                      String verdict,
                                      String riskLevel,
                                      String query,
                                      Boolean bookmarkedOnly,
                                      Boolean unreadOnly,
                                      int limit) {
        List<ItemEntity> items = itemMapper.selectList(
                new LambdaQueryWrapper<ItemEntity>()
                        .orderByDesc(ItemEntity::getPublishedAt)
                        .orderByDesc(ItemEntity::getFetchedAt)
        );
        if (items.isEmpty()) {
            return List.of();
        }

        Map<Long, SourceEntity> sourcesById = sourceMapper.selectList(null).stream()
                .collect(Collectors.toMap(SourceEntity::getId, Function.identity(), (a, b) -> a));
        Map<Long, ItemAnalysisEntity> analysesByItemId = analysisMapper.selectList(null).stream()
                .collect(Collectors.toMap(ItemAnalysisEntity::getItemId, Function.identity(), (a, b) -> a));
        Map<Long, UserNoteEntity> notesByItemId = noteMapper.selectList(null).stream()
                .collect(Collectors.toMap(UserNoteEntity::getItemId, Function.identity(), (a, b) -> a));

        String q = query == null ? "" : query.trim().toLowerCase(Locale.ROOT);
        int max = limit <= 0 ? 100 : Math.min(limit, 300);

        List<ItemCardDto> result = new ArrayList<>();
        for (ItemEntity item : items) {
            SourceEntity source = item.getSourceId() != null ? sourcesById.get(item.getSourceId()) : null;
            ItemAnalysisEntity analysis = analysesByItemId.get(item.getId());
            UserNoteEntity note = notesByItemId.get(item.getId());

            String itemPack = source != null
                    ? source.getPackCode()
                    : String.valueOf(item.getMetadataJson().getOrDefault("pack_code", "ai_agent"));

            if (packCode != null && !packCode.isBlank() && !"all".equalsIgnoreCase(packCode)
                    && !packCode.equalsIgnoreCase(itemPack)) {
                continue;
            }
            if (contentType != null && !contentType.isBlank() && !"all".equalsIgnoreCase(contentType)
                    && !contentType.equalsIgnoreCase(item.getContentType())) {
                continue;
            }
            if (verdict != null && !verdict.isBlank() && !"all".equalsIgnoreCase(verdict)) {
                if (analysis == null || !verdict.equalsIgnoreCase(analysis.getVerdict())) {
                    continue;
                }
            }
            if (riskLevel != null && !riskLevel.isBlank() && !"all".equalsIgnoreCase(riskLevel)) {
                SecurityReport sr = analysis != null ? analysis.getSecurityReportJson() : null;
                String actualRisk = sr != null ? sr.getRiskLevel() : "low";
                if (!riskLevel.equalsIgnoreCase(actualRisk)) {
                    continue;
                }
            }
            if (Boolean.TRUE.equals(bookmarkedOnly)) {
                if (note == null || !Boolean.TRUE.equals(note.getIsBookmarked())) {
                    continue;
                }
            }
            if (Boolean.TRUE.equals(unreadOnly)) {
                if (note != null && Boolean.TRUE.equals(note.getIsRead())) {
                    continue;
                }
            }
            if (!q.isBlank() && !matchesQuery(item, analysis, note, q)) {
                continue;
            }

            result.add(ApiDtos.toCard(item, source, analysis, note));
            if (result.size() >= max) {
                break;
            }
        }
        return result;
    }

    public Optional<ItemDetailDto> getItemDetail(Long id) {
        ItemEntity item = itemMapper.selectById(id);
        if (item == null) {
            return Optional.empty();
        }
        SourceEntity source = item.getSourceId() != null ? sourceMapper.selectById(item.getSourceId()) : null;
        ItemAnalysisEntity analysis = analysisMapper.selectOne(
                new LambdaQueryWrapper<ItemAnalysisEntity>().eq(ItemAnalysisEntity::getItemId, id)
        );
        UserNoteEntity note = noteMapper.selectOne(
                new LambdaQueryWrapper<UserNoteEntity>().eq(UserNoteEntity::getItemId, id)
        );
        return Optional.of(ApiDtos.toDetail(item, source, analysis, note));
    }

    public NoteDto upsertNote(Long itemId, UpdateNoteRequest req) {
        ItemEntity item = itemMapper.selectById(itemId);
        if (item == null) {
            throw new IllegalArgumentException("Item not found: " + itemId);
        }
        UserNoteEntity existing = noteMapper.selectOne(
                new LambdaQueryWrapper<UserNoteEntity>().eq(UserNoteEntity::getItemId, itemId)
        );
        if (existing == null) {
            UserNoteEntity created = new UserNoteEntity();
            created.setItemId(itemId);
            created.setIsBookmarked(Boolean.TRUE.equals(req.isBookmarked()));
            created.setIsRead(Boolean.TRUE.equals(req.isRead()));
            created.setNoteMarkdown(req.noteMarkdown() != null ? req.noteMarkdown() : "");
            created.setUpdatedAt(OffsetDateTime.now());
            noteMapper.insert(created);
            return NoteDto.from(created);
        } else {
            if (req.isBookmarked() != null) existing.setIsBookmarked(req.isBookmarked());
            if (req.isRead() != null) existing.setIsRead(req.isRead());
            if (req.noteMarkdown() != null) existing.setNoteMarkdown(req.noteMarkdown());
            existing.setUpdatedAt(OffsetDateTime.now());
            noteMapper.updateById(existing);
            return NoteDto.from(existing);
        }
    }

    public List<PackSummary> listPacks() {
        List<SourceEntity> sources = sourceMapper.selectList(null);
        List<ItemEntity> items = itemMapper.selectList(null);
        Map<Long, String> sourcePackMap = sources.stream()
                .collect(Collectors.toMap(SourceEntity::getId, SourceEntity::getPackCode, (a, b) -> a));

        Map<String, Long> itemCounts = new HashMap<>();
        for (ItemEntity item : items) {
            String pack = item.getSourceId() != null
                    ? sourcePackMap.getOrDefault(item.getSourceId(), "ai_agent")
                    : String.valueOf(item.getMetadataJson().getOrDefault("pack_code", "ai_agent"));
            itemCounts.merge(pack, 1L, Long::sum);
        }

        List<PackSummary> summaries = new ArrayList<>();
        for (Map.Entry<String, String[]> entry : PACK_CATALOG.entrySet()) {
            String code = entry.getKey();
            List<SourceEntity> packSources = sources.stream()
                    .filter(s -> code.equalsIgnoreCase(s.getPackCode()))
                    .toList();
            int enabledCount = (int) packSources.stream().filter(s -> Boolean.TRUE.equals(s.getEnabled())).count();
            summaries.add(new PackSummary(
                    code,
                    entry.getValue()[0],
                    entry.getValue()[1],
                    packSources.size(),
                    enabledCount,
                    itemCounts.getOrDefault(code, 0L),
                    enabledCount > 0
            ));
        }
        return summaries;
    }

    public String buildLibraryMarkdownExport(String packCode, String query) {
        List<ItemCardDto> saved = listFeed(packCode, null, null, null, query, true, null, 300);
        StringBuilder md = new StringBuilder();
        md.append("# Fathom Library Export\n\n");
        md.append("> Generated: ").append(OffsetDateTime.now()).append(" | Bookmarked signals: ").append(saved.size()).append("\n\n");

        for (ItemCardDto item : saved) {
            md.append("## ").append(item.title()).append("\n\n");
            md.append("- **URL**: ").append(item.canonicalUrl()).append("\n");
            md.append("- **Pack**: `").append(item.packCode()).append("` | **Type**: `").append(item.contentType())
                    .append("` | **Provenance**: `").append(item.provenance()).append("`\n");
            if (item.analysis() != null) {
                md.append("- **Verdict**: `").append(item.analysis().verdict()).append("` (Score: ")
                        .append(item.analysis().score()).append("/100)");
                if (item.analysis().securityReport() != null) {
                    md.append(" | **Security Risk**: `").append(item.analysis().securityReport().getRiskLevel()).append("`");
                }
                md.append("\n");
                md.append("- **One-liner**: ").append(item.analysis().oneLiner()).append("\n");
                if (item.analysis().highlights() != null && !item.analysis().highlights().isEmpty()) {
                    md.append("\n### Verified Highlights\n");
                    for (String h : item.analysis().highlights()) {
                        md.append("- ").append(h).append("\n");
                    }
                }
            }
            if (item.note() != null && item.note().noteMarkdown() != null && !item.note().noteMarkdown().isBlank()) {
                md.append("\n### Personal Notes\n\n");
                md.append(item.note().noteMarkdown()).append("\n");
            }
            md.append("\n---\n\n");
        }
        return md.toString();
    }

    private boolean matchesQuery(ItemEntity item, ItemAnalysisEntity analysis, UserNoteEntity note, String q) {
        if (contains(item.getTitle(), q) || contains(item.getRawSummary(), q) || contains(item.getAuthor(), q)
                || contains(item.getCanonicalUrl(), q)) {
            return true;
        }
        if (analysis != null) {
            if (contains(analysis.getOneLiner(), q) || contains(analysis.getFitScenarios(), q)) {
                return true;
            }
            if (analysis.getTagsJson() != null && analysis.getTagsJson().stream().anyMatch(t -> contains(t, q))) {
                return true;
            }
        }
        return note != null && contains(note.getNoteMarkdown(), q);
    }

    private boolean contains(String text, String q) {
        return text != null && text.toLowerCase(Locale.ROOT).contains(q);
    }
}
