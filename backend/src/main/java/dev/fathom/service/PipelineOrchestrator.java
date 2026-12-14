package dev.fathom.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import dev.fathom.config.FathomProperties;
import dev.fathom.dto.ApiDtos.CleanupItemsResponse;
import dev.fathom.dto.ApiDtos.FetchRunSummary;
import dev.fathom.dto.ApiDtos.ReanalyzeBatchResponse;
import dev.fathom.entity.ItemAnalysisEntity;
import dev.fathom.entity.ItemEntity;
import dev.fathom.entity.SourceEntity;
import dev.fathom.mapper.ItemAnalysisMapper;
import dev.fathom.mapper.ItemMapper;
import dev.fathom.mapper.SourceMapper;
import dev.fathom.service.analyzer.VerificationAnalyzer;
import dev.fathom.service.collector.CollectedSignal;
import dev.fathom.service.collector.SignalCollector;
import dev.fathom.service.github.GitHubInspector;
import dev.fathom.service.github.GitHubUrlCanonicalizer;
import dev.fathom.storage.SnapshotStorage;
import org.jsoup.Jsoup;
import org.jsoup.nodes.Document;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;

import java.time.OffsetDateTime;
import java.util.*;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Function;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

@Service
public class PipelineOrchestrator {

    private static final Logger log = LoggerFactory.getLogger(PipelineOrchestrator.class);
    public static final int DEFAULT_REANALYZE_BATCH_LIMIT = 8;
    public static final int MAX_REANALYZE_BATCH_LIMIT = 20;
    public static final int DEFAULT_REANALYZE_MIN_SCORE = 50;
    public static final int DEFAULT_CLEANUP_OLDER_THAN_DAYS = 30;
    public static final int MIN_CLEANUP_OLDER_THAN_DAYS = 7;
    public static final int MAX_CLEANUP_OLDER_THAN_DAYS = 365;
    private static final Pattern CJK_PATTERN = Pattern.compile("[\\u4e00-\\u9fff]");

    private final AtomicBoolean running = new AtomicBoolean(false);

    private final FathomProperties properties;
    private final SourceMapper sourceMapper;
    private final ItemMapper itemMapper;
    private final ItemAnalysisMapper analysisMapper;
    private final List<SignalCollector> collectors;
    private final GitHubInspector gitHubInspector;
    private final VerificationAnalyzer verificationAnalyzer;
    private final SnapshotStorage snapshotStorage;
    private final RestClient restClient;

    public PipelineOrchestrator(FathomProperties properties,
                                SourceMapper sourceMapper,
                                ItemMapper itemMapper,
                                ItemAnalysisMapper analysisMapper,
                                List<SignalCollector> collectors,
                                GitHubInspector gitHubInspector,
                                VerificationAnalyzer verificationAnalyzer,
                                SnapshotStorage snapshotStorage,
                                RestClient restClient) {
        this.properties = properties;
        this.sourceMapper = sourceMapper;
        this.itemMapper = itemMapper;
        this.analysisMapper = analysisMapper;
        this.collectors = collectors;
        this.gitHubInspector = gitHubInspector;
        this.verificationAnalyzer = verificationAnalyzer;
        this.snapshotStorage = snapshotStorage;
        this.restClient = restClient;
    }

    @Scheduled(cron = "${fathom.scheduler.cron:0 */30 * * * *}")
    public void scheduledRun() {
        if (!properties.getScheduler().isEnabled()) {
            return;
        }
        log.info("Starting scheduled Fathom signal collection cycle");
        FetchRunSummary summary = fetchAllEnabledSources();
        log.info("Scheduled cycle complete: sources={}, discovered={}, analyzed={}, errors={}",
                summary.sourcesProcessed(), summary.itemsDiscovered(), summary.itemsAnalyzed(), summary.errors().size());
    }

    @Scheduled(cron = "${fathom.scheduler.cleanup-cron:0 0 3 * * *}", zone = "UTC")
    public void scheduledNoiseCleanup() {
        if (!properties.getScheduler().isEnabled()) {
            return;
        }
        try {
            CleanupItemsResponse result = cleanupOldSkipNoise(DEFAULT_CLEANUP_OLDER_THAN_DAYS);
            log.info("Scheduled old-noise cleanup complete: deletedItems={}, olderThanDays={}",
                    result.deletedItems(), result.olderThanDays());
        } catch (Exception e) {
            log.warn("Scheduled old-noise cleanup failed (best-effort): {}", e.getMessage());
        }
    }

    public static int normalizeCleanupOlderThanDays(Integer olderThanDays) {
        if (olderThanDays == null) {
            return DEFAULT_CLEANUP_OLDER_THAN_DAYS;
        }
        return Math.max(MIN_CLEANUP_OLDER_THAN_DAYS, Math.min(olderThanDays, MAX_CLEANUP_OLDER_THAN_DAYS));
    }

    public CleanupItemsResponse cleanupOldSkipNoise(Integer olderThanDays) {
        int effectiveDays = normalizeCleanupOlderThanDays(olderThanDays);
        int deleted = itemMapper.deleteOldSkipNoiseItems(effectiveDays);
        return new CleanupItemsResponse(Math.max(0, deleted), effectiveDays);
    }

    public boolean isRunning() {
        return running.get();
    }

    public FetchRunSummary fetchAllEnabledSources() {
        if (!running.compareAndSet(false, true)) {
            return new FetchRunSummary(false, true, 0, 0, 0, List.of("A collection cycle is already in progress."));
        }
        try {
            List<SourceEntity> sources = sourceMapper.selectList(
                    new LambdaQueryWrapper<SourceEntity>().eq(SourceEntity::getEnabled, true)
            );
            return executeForSources(sources);
        } finally {
            running.set(false);
        }
    }

    public FetchRunSummary fetchSingleSource(Long sourceId) {
        SourceEntity source = sourceMapper.selectById(sourceId);
        if (source == null) {
            throw new IllegalArgumentException("Source not found: " + sourceId);
        }
        if (!running.compareAndSet(false, true)) {
            return new FetchRunSummary(false, true, 0, 0, 0, List.of("A collection cycle is already in progress."));
        }
        try {
            return executeForSources(List.of(source));
        } finally {
            running.set(false);
        }
    }

    private FetchRunSummary executeForSources(List<SourceEntity> sources) {
        AtomicInteger discovered = new AtomicInteger();
        AtomicInteger analyzed = new AtomicInteger();
        List<String> errors = new CopyOnWriteArrayList<>();

        try (ExecutorService executor = Executors.newVirtualThreadPerTaskExecutor()) {
            List<Future<?>> futures = new ArrayList<>();
            for (SourceEntity source : sources) {
                futures.add(executor.submit(() -> processSource(source, discovered, analyzed, errors)));
            }
            for (Future<?> f : futures) {
                try {
                    f.get();
                } catch (Exception e) {
                    errors.add(e.getMessage());
                }
            }
        }
        return new FetchRunSummary(true, false, sources.size(), discovered.get(), analyzed.get(), errors);
    }

    private void processSource(SourceEntity source,
                               AtomicInteger discovered,
                               AtomicInteger analyzed,
                               List<String> errors) {
        Optional<SignalCollector> collectorOpt = collectors.stream()
                .filter(c -> c.supports(source.getSourceType()))
                .findFirst();
        if (collectorOpt.isEmpty()) {
            return;
        }
        try {
            List<CollectedSignal> signals = collectorOpt.get().collect(source);
            for (CollectedSignal signal : signals) {
                ItemEntity existing = itemMapper.selectOne(
                        new LambdaQueryWrapper<ItemEntity>().eq(ItemEntity::getCanonicalUrl, signal.canonicalUrl())
                );
                if (existing != null) {
                    continue;
                }
                discovered.incrementAndGet();
                ItemEntity item = enrichAndSave(signal, source);
                if (analyzeAndPersist(item) != null) {
                    analyzed.incrementAndGet();
                }
            }
            source.setLastFetchedAt(OffsetDateTime.now());
            source.setLastError(null);
            source.setUpdatedAt(OffsetDateTime.now());
            sourceMapper.updateById(source);
        } catch (Exception e) {
            String msg = source.getName() + ": " + e.getMessage();
            log.warn("Source fetch failed for {}: {}", source.getName(), e.getMessage());
            errors.add(msg);
            source.setLastFetchedAt(OffsetDateTime.now());
            source.setLastError(truncate(e.getMessage(), 500));
            source.setUpdatedAt(OffsetDateTime.now());
            sourceMapper.updateById(source);
        }
    }

    public ItemEntity ingestManualUrl(String rawUrl, String packCode, String contentTypeHint) {
        String canonicalUrl = GitHubUrlCanonicalizer.canonicalizeUrl(rawUrl);
        ItemEntity existing = itemMapper.selectOne(
                new LambdaQueryWrapper<ItemEntity>().eq(ItemEntity::getCanonicalUrl, canonicalUrl)
        );
        if (existing != null) {
            analyzeAndPersist(existing);
            return existing;
        }

        String resolvedPack = (packCode == null || packCode.isBlank()) ? "ai_agent" : packCode.trim();
        Map<String, Object> metadata = new LinkedHashMap<>();
        metadata.put("pack_code", resolvedPack);

        String title = canonicalUrl;
        String author = "manual";
        String summary = "";
        String content = "";
        String contentType = (contentTypeHint == null || contentTypeHint.isBlank()) ? "article" : contentTypeHint;

        Optional<GitHubUrlCanonicalizer.RepoRef> repoRef = GitHubUrlCanonicalizer.extractRepoRef(canonicalUrl);
        if (repoRef.isPresent()) {
            contentType = (contentTypeHint == null || contentTypeHint.isBlank()) ? "repo" : contentTypeHint;
            Optional<GitHubInspector.GitHubInspectionResult> inspected = gitHubInspector.inspectRepo(repoRef.get());
            if (inspected.isPresent()) {
                GitHubInspector.GitHubInspectionResult r = inspected.get();
                title = r.fullName() + (r.description().isBlank() ? "" : " — " + truncate(r.description(), 100));
                author = r.author();
                summary = r.description();
                content = r.readme().isBlank() ? r.description() : r.readme();
                metadata.putAll(r.metadata());
                if (r.skillMdContent() != null && !r.skillMdContent().isBlank() && (contentTypeHint == null || contentTypeHint.isBlank())) {
                    contentType = "skill";
                }
            } else {
                title = repoRef.get().fullName();
                author = repoRef.get().owner();
                summary = "GitHub repository queued for inspection.";
            }
        } else {
            try {
                String html = restClient.get().uri(canonicalUrl).retrieve().body(String.class);
                if (html != null && !html.isBlank()) {
                    Document doc = Jsoup.parse(html, canonicalUrl);
                    if (!doc.title().isBlank()) title = doc.title().trim();
                    String metaDesc = doc.select("meta[name=description], meta[property=og:description]").attr("content");
                    String metaAuthor = doc.select("meta[name=author]").attr("content");
                    if (!metaAuthor.isBlank()) author = metaAuthor;
                    String bodyText = doc.body() != null ? doc.body().text() : "";
                    summary = !metaDesc.isBlank() ? metaDesc : truncate(bodyText, 300);
                    content = truncate(bodyText, 24_000);
                }
            } catch (Exception e) {
                log.debug("Direct URL fetch fallback for {}: {}", canonicalUrl, e.getMessage());
                summary = "Manually submitted URL (" + e.getClass().getSimpleName() + " while fetching live preview).";
            }
        }

        CollectedSignal signal = new CollectedSignal(
                canonicalUrl,
                contentType,
                "manual",
                title,
                author,
                summary,
                content,
                metadata,
                OffsetDateTime.now()
        );

        ItemEntity saved = enrichAndSave(signal, null);
        analyzeAndPersist(saved);
        return saved;
    }

    public ItemAnalysisEntity reanalyzeItem(Long itemId) {
        ItemEntity item = itemMapper.selectById(itemId);
        if (item == null) {
            throw new IllegalArgumentException("Item not found: " + itemId);
        }
        return analyzeAndPersist(item);
    }

    public static boolean containsChinese(String text) {
        return text != null && CJK_PATTERN.matcher(text).find();
    }

    public static int normalizeBatchLimit(Integer limit) {
        if (limit == null) {
            return DEFAULT_REANALYZE_BATCH_LIMIT;
        }
        return Math.max(1, Math.min(limit, MAX_REANALYZE_BATCH_LIMIT));
    }

    public static int normalizeMinScore(Integer minScore) {
        if (minScore == null) {
            return DEFAULT_REANALYZE_MIN_SCORE;
        }
        return Math.max(0, Math.min(minScore, 100));
    }

    public static boolean isMissingBilingual(ItemAnalysisEntity analysis) {
        if (analysis == null) {
            return true;
        }
        return !containsChinese(analysis.getOneLiner())
                || isBlank(analysis.getTitleZh())
                || isBlank(analysis.getSummaryZh())
                || isBlank(analysis.getSummaryEn());
    }

    private static boolean isBlank(String text) {
        return text == null || text.isBlank();
    }

    public ReanalyzeBatchResponse reanalyzeBatch(Integer limit, Integer minScore, Boolean onlyNonChinese) {
        return reanalyzeBatch(limit, minScore, onlyNonChinese, null);
    }

    public ReanalyzeBatchResponse reanalyzeBatch(Integer limit,
                                                 Integer minScore,
                                                 Boolean onlyNonChinese,
                                                 Boolean onlyMissingBilingual) {
        int effectiveLimit = normalizeBatchLimit(limit);
        int effectiveMinScore = normalizeMinScore(minScore);
        boolean filterMissingBilingual = onlyMissingBilingual != null
                ? onlyMissingBilingual
                : (onlyNonChinese == null || onlyNonChinese);

        List<ItemEntity> allItems = itemMapper.selectList(null);
        if (allItems.isEmpty()) {
            return new ReanalyzeBatchResponse(effectiveLimit, 0, 0, 0, 0, 0, List.of());
        }

        Map<Long, ItemAnalysisEntity> analysesByItemId = new HashMap<>(
                analysisMapper.selectList(null).stream()
                        .collect(Collectors.toMap(ItemAnalysisEntity::getItemId, Function.identity(), (a, b) -> a))
        );

        Comparator<ItemEntity> candidateOrder = Comparator.<ItemEntity>comparingInt(item -> {
                    ItemAnalysisEntity analysis = analysesByItemId.get(item.getId());
                    boolean isSkip = analysis != null && "skip".equalsIgnoreCase(analysis.getVerdict());
                    return isSkip ? 1 : 0;
                })
                .thenComparing(Comparator.<ItemEntity>comparingInt(item -> {
                    ItemAnalysisEntity analysis = analysesByItemId.get(item.getId());
                    return analysis != null && analysis.getScore() != null ? analysis.getScore() : 0;
                }).reversed())
                .thenComparing(
                        item -> item.getPublishedAt() != null ? item.getPublishedAt() : item.getFetchedAt(),
                        Comparator.nullsLast(Comparator.reverseOrder())
                )
                .thenComparing(ItemEntity::getId, Comparator.nullsLast(Comparator.reverseOrder()));

        List<ItemEntity> candidates = allItems.stream()
                .filter(item -> matchesReanalyzeBatch(analysesByItemId.get(item.getId()), effectiveMinScore, filterMissingBilingual))
                .sorted(candidateOrder)
                .toList();

        List<ItemEntity> batch = candidates.subList(0, Math.min(effectiveLimit, candidates.size()));
        int processed = 0;
        int updated = 0;
        List<String> errors = new ArrayList<>();
        Set<Long> processedIds = new HashSet<>();

        for (ItemEntity item : batch) {
            processed++;
            if (item.getId() != null) {
                processedIds.add(item.getId());
            }
            try {
                ItemAnalysisEntity persisted = analyzeAndPersistOrThrow(item);
                analysesByItemId.put(item.getId(), persisted);
                updated++;
            } catch (Exception e) {
                String msg = e.getMessage() != null && !e.getMessage().isBlank()
                        ? e.getMessage()
                        : e.getClass().getSimpleName();
                errors.add("Item " + item.getId() + ": " + msg);
            }
        }

        int failed = Math.max(0, processed - updated);
        long remaining = allItems.stream()
                .filter(item -> filterMissingBilingual || !processedIds.contains(item.getId()))
                .filter(item -> matchesReanalyzeBatch(analysesByItemId.get(item.getId()), effectiveMinScore, filterMissingBilingual))
                .count();
        long remainingMissingBilingual = allItems.stream()
                .filter(item -> matchesReanalyzeBatch(analysesByItemId.get(item.getId()), effectiveMinScore, true))
                .count();

        return new ReanalyzeBatchResponse(
                effectiveLimit,
                processed,
                updated,
                failed,
                remaining,
                remainingMissingBilingual,
                errors
        );
    }

    private static boolean matchesReanalyzeBatch(ItemAnalysisEntity analysis,
                                                 int minScore,
                                                 boolean onlyMissingBilingual) {
        int score = analysis != null && analysis.getScore() != null ? analysis.getScore() : 0;
        if (score < minScore) {
            return false;
        }
        if (onlyMissingBilingual) {
            return isMissingBilingual(analysis);
        }
        return true;
    }

    private ItemEntity enrichAndSave(CollectedSignal signal, SourceEntity source) {
        Map<String, Object> metadata = new LinkedHashMap<>(signal.metadata());
        if (source != null) {
            metadata.put("pack_code", source.getPackCode());
        }

        String rawContent = signal.rawContent();
        String rawSummary = signal.rawSummary();
        String contentType = signal.contentType();

        // Enrich GitHub repo URLs with README + SKILL.md / AGENTS.md / mcp.json / tests inspection
        Optional<GitHubUrlCanonicalizer.RepoRef> repoRef = GitHubUrlCanonicalizer.extractRepoRef(signal.canonicalUrl());
        if (repoRef.isPresent() && !metadata.containsKey("detected_files")) {
            Optional<GitHubInspector.GitHubInspectionResult> inspected = gitHubInspector.inspectRepo(repoRef.get());
            if (inspected.isPresent()) {
                GitHubInspector.GitHubInspectionResult r = inspected.get();
                metadata.putAll(r.metadata());
                if ((rawContent == null || rawContent.length() < 200) && !r.readme().isBlank()) {
                    rawContent = r.readme();
                }
                if ((rawSummary == null || rawSummary.isBlank()) && !r.description().isBlank()) {
                    rawSummary = r.description();
                }
                if (r.skillMdContent() != null && !r.skillMdContent().isBlank() && "repo".equalsIgnoreCase(contentType)) {
                    contentType = "skill";
                }
            }
        }

        ItemEntity item = new ItemEntity();
        item.setSourceId(source != null ? source.getId() : null);
        item.setCanonicalUrl(signal.canonicalUrl());
        item.setContentType(contentType);
        item.setProvenance(signal.provenance());
        item.setTitle(truncate(signal.title(), 500));
        item.setAuthor(truncate(signal.author(), 190));
        item.setRawSummary(rawSummary);
        item.setRawContent(rawContent);
        item.setMetadataJson(metadata);
        item.setStatus("pending");
        item.setPublishedAt(signal.publishedAt() != null ? signal.publishedAt() : OffsetDateTime.now());
        item.setFetchedAt(OffsetDateTime.now());

        itemMapper.insert(item);

        // Persist raw snapshot asynchronously/best-effort via SnapshotStorage (local or Cloudflare R2)
        if (rawContent != null && !rawContent.isBlank()) {
            try {
                String ref = snapshotStorage.putText("items/item-" + item.getId() + ".md", rawContent, "text/markdown");
                metadata.put("snapshot_ref", ref);
                item.setMetadataJson(metadata);
                itemMapper.updateById(item);
            } catch (Exception e) {
                log.debug("Snapshot store skipped for item {}: {}", item.getId(), e.getMessage());
            }
        }

        return item;
    }

    private ItemAnalysisEntity analyzeAndPersist(ItemEntity item) {
        try {
            return analyzeAndPersistOrThrow(item);
        } catch (Exception e) {
            return null;
        }
    }

    private ItemAnalysisEntity analyzeAndPersistOrThrow(ItemEntity item) {
        try {
            ItemAnalysisEntity computed = verificationAnalyzer.analyze(item);
            computed.setItemId(item.getId());
            ItemAnalysisEntity existing = analysisMapper.selectOne(
                    new LambdaQueryWrapper<ItemAnalysisEntity>().eq(ItemAnalysisEntity::getItemId, item.getId())
            );
            if (existing != null) {
                computed.setId(existing.getId());
                analysisMapper.updateById(computed);
            } else {
                analysisMapper.insert(computed);
            }
            item.setStatus("analyzed");
            itemMapper.updateById(item);
            return computed;
        } catch (Exception e) {
            log.warn("Analysis failed for item {}: {}", item.getId(), e.getMessage());
            item.setStatus("failed");
            itemMapper.updateById(item);
            throw e;
        }
    }

    private String truncate(String value, int max) {
        if (value == null) return "";
        return value.length() <= max ? value : value.substring(0, max - 1) + "…";
    }
}
