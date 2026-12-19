package dev.fathom.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.fathom.auth.AdminAuthFilter;
import dev.fathom.auth.AdminTokenService;
import dev.fathom.auth.AuthenticatedUser;
import dev.fathom.config.FathomProperties;
import dev.fathom.controller.FeedController;
import dev.fathom.controller.SourceController;
import dev.fathom.dto.ApiDtos.CleanupItemsRequest;
import dev.fathom.dto.ApiDtos.CleanupItemsResponse;
import dev.fathom.entity.ItemAnalysisEntity;
import dev.fathom.entity.ItemEntity;
import dev.fathom.entity.SourceEntity;
import dev.fathom.mapper.ItemAnalysisMapper;
import dev.fathom.mapper.ItemMapper;
import dev.fathom.mapper.SourceMapper;
import dev.fathom.model.SecurityReport;
import dev.fathom.service.analyzer.VerificationAnalyzer;
import dev.fathom.service.github.GitHubInspector;
import dev.fathom.storage.SnapshotStorage;
import org.apache.ibatis.annotations.Delete;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.web.client.RestClient;
import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.NodeList;

import javax.xml.XMLConstants;
import javax.xml.parsers.DocumentBuilderFactory;
import java.io.ByteArrayInputStream;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class Sprint3FeedAndCleanupTest {

    private static final Pattern RFC_2822_UTC_PATTERN = Pattern.compile(
            "^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), \\d{2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \\d{4} \\d{2}:\\d{2}:\\d{2} GMT$"
    );

    @Mock
    private SourceMapper sourceMapper;
    @Mock
    private ItemMapper itemMapper;
    @Mock
    private ItemAnalysisMapper analysisMapper;
    @Mock
    private GitHubInspector gitHubInspector;
    @Mock
    private VerificationAnalyzer verificationAnalyzer;
    @Mock
    private SnapshotStorage snapshotStorage;
    @Mock
    private FathomQueryService queryService;
    @Mock
    private RssProbeService rssProbeService;
    @Mock
    private OpmlService opmlService;

    private Document parseXmlStrictly(String xml) throws Exception {
        DocumentBuilderFactory factory = DocumentBuilderFactory.newInstance();
        factory.setNamespaceAware(true);
        factory.setFeature(XMLConstants.FEATURE_SECURE_PROCESSING, true);
        factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
        return factory.newDocumentBuilder()
                .parse(new ByteArrayInputStream(xml.getBytes(StandardCharsets.UTF_8)));
    }

    @Test
    void generatesValidRss20WithBilingualTitlesKeywordFilterBacklinksAndXmlEscaping() throws Exception {
        FathomProperties props = new FathomProperties();
        props.getAuth().setFrontendBaseUrl("https://radar.manbangbang.com/");
        RssFeedService rssFeedService = new RssFeedService(props, sourceMapper, itemMapper, analysisMapper);
        FeedController controller = new FeedController(rssFeedService);

        SourceEntity agentSource = new SourceEntity();
        agentSource.setId(1L);
        agentSource.setPackCode("ai_agent");
        agentSource.setName("Agent & <Ops> Radar");

        SourceEntity engSource = new SourceEntity();
        engSource.setId(2L);
        engSource.setPackCode("ai_engineering");
        engSource.setName("AI Engineering");

        ItemEntity specialCharsHigh = new ItemEntity();
        specialCharsHigh.setId(101L);
        specialCharsHigh.setSourceId(1L);
        specialCharsHigh.setTitle("MCP <Sandbox> & \"Agent\" Harness");
        specialCharsHigh.setCanonicalUrl("https://example.com/mcp?a=1&b=2");
        specialCharsHigh.setPublishedAt(OffsetDateTime.parse("2026-05-05T08:30:00Z"));
        specialCharsHigh.setFetchedAt(OffsetDateTime.parse("2026-05-05T08:35:00Z"));

        ItemEntity newerEngHigh = new ItemEntity();
        newerEngHigh.setId(102L);
        newerEngHigh.setSourceId(2L);
        newerEngHigh.setTitle("FlashMLA Kernel Benchmarks");
        newerEngHigh.setCanonicalUrl("https://example.com/flashmla");
        newerEngHigh.setPublishedAt(null); // Falls back to fetchedAt
        newerEngHigh.setFetchedAt(OffsetDateTime.parse("2026-05-06T14:15:00Z"));

        ItemEntity belowMinScore = new ItemEntity();
        belowMinScore.setId(103L);
        belowMinScore.setSourceId(1L);
        belowMinScore.setTitle("Medium Signal Post");
        belowMinScore.setCanonicalUrl("https://example.com/medium");
        belowMinScore.setPublishedAt(OffsetDateTime.parse("2026-05-07T09:00:00Z"));

        ItemEntity skipVerdictHighScore = new ItemEntity();
        skipVerdictHighScore.setId(104L);
        skipVerdictHighScore.setSourceId(1L);
        skipVerdictHighScore.setTitle("Skipped Promo");
        skipVerdictHighScore.setCanonicalUrl("https://example.com/skip");
        skipVerdictHighScore.setPublishedAt(OffsetDateTime.parse("2026-05-07T10:00:00Z"));

        ItemEntity unanalyzedItem = new ItemEntity();
        unanalyzedItem.setId(105L);
        unanalyzedItem.setSourceId(1L);
        unanalyzedItem.setTitle("Pending Item");
        unanalyzedItem.setCanonicalUrl("https://example.com/pending");
        unanalyzedItem.setPublishedAt(OffsetDateTime.parse("2026-05-07T11:00:00Z"));

        ItemAnalysisEntity a101 = new ItemAnalysisEntity();
        a101.setItemId(101L);
        a101.setScore(94);
        a101.setVerdict("must_read");
        a101.setOneLiner("Isolates tool calls with <strict> sandboxing & policy checks.");
        a101.setTitleZh("MCP <沙箱> & \"智能体\" 隔离框架");
        a101.setTitleEn("MCP <Sandbox> & \"Agent\" Isolation Harness");
        a101.setSummaryZh("用 <严格> 策略隔离工具调用 & 权限边界。");
        a101.setSummaryEn("Isolates tool calls with <strict> sandboxing & policy checks.");
        a101.setHighlightsZhJson(List.of("零信任 <shell> 隔离", "支持 A & B 工作流", "低开销策略拦截", "超出3条应被截断"));
        a101.setHighlightsEnJson(List.of("Zero-trust <shell> isolation", "Handles A & B workflows", "Low-overhead policy hooks", "Fourth highlight truncated"));
        a101.setHighlightsJson(List.of("Legacy highlight"));
        a101.setTagsJson(List.of("mcp", "security&ops", "ai_agent"));
        a101.setSecurityReportJson(new SecurityReport("medium", true, List.of()));

        ItemAnalysisEntity a102 = new ItemAnalysisEntity();
        a102.setItemId(102L);
        a102.setScore(88);
        a102.setVerdict("must_read");
        a102.setOneLiner("2.4x decode throughput on H800.");
        a102.setTitleZh("FlashMLA 核函数 H800 吞吐基准");
        a102.setTitleEn("FlashMLA Kernel Benchmarks on H800");
        a102.setSummaryZh("在 H800 上实现 2.4 倍解码吞吐提升。");
        a102.setSummaryEn("Delivers 2.4x decode throughput on H800.");
        a102.setHighlightsZhJson(List.of("FP8 KV 缓存优化", "生产级基准数据"));
        a102.setHighlightsEnJson(List.of("FP8 KV cache", "Production benchmarks"));
        a102.setTagsJson(List.of("cuda", "inference"));
        a102.setSecurityReportJson(new SecurityReport("low", false, List.of()));

        ItemAnalysisEntity a103 = new ItemAnalysisEntity();
        a103.setItemId(103L);
        a103.setScore(70);
        a103.setVerdict("skim");
        a103.setOneLiner("Worth skimming.");

        ItemAnalysisEntity a104 = new ItemAnalysisEntity();
        a104.setItemId(104L);
        a104.setScore(90);
        a104.setVerdict("skip");
        a104.setOneLiner("Should be excluded because verdict is skip.");

        when(sourceMapper.selectList(any())).thenReturn(List.of(agentSource, engSource));
        when(itemMapper.selectList(any())).thenReturn(List.of(
                specialCharsHigh, newerEngHigh, belowMinScore, skipVerdictHighScore, unanalyzedItem
        ));
        when(analysisMapper.selectList(any())).thenReturn(List.of(a101, a102, a103, a104));

        // 1. Default params (lang=zh default, all packs, minScore=75, limit=30) via controller
        ResponseEntity<byte[]> response = controller.getCuratedRssFeed(
                null, null, null, null, null, new MockHttpServletRequest("GET", "/api/feed.xml")
        );
        assertThat(response.getStatusCode().value()).isEqualTo(200);
        assertThat(response.getHeaders().getContentType()).isNotNull();
        assertThat(response.getHeaders().getContentType().toString()).isEqualTo("application/rss+xml;charset=UTF-8");
        assertThat(response.getHeaders().getCacheControl()).isEqualTo("max-age=300, public");

        String xml = new String(response.getBody(), StandardCharsets.UTF_8);

        // Brand rule: zero self-claims of 开源 / open-source / ljbclannad
        assertThat(xml).doesNotContain("开源").doesNotContainIgnoringCase("open-source").doesNotContainIgnoringCase("ljbclannad");

        // Raw XML properly escapes &, <, > in title & URL
        assertThat(xml).contains("[94分] MCP &lt;沙箱&gt; &amp; &quot;智能体&quot; 隔离框架");
        assertThat(xml).contains("https://example.com/mcp?a=1&amp;b=2");

        // Strictly valid XML document
        Document doc = parseXmlStrictly(xml);
        Element rss = doc.getDocumentElement();
        assertThat(rss.getTagName()).isEqualTo("rss");
        assertThat(rss.getAttribute("version")).isEqualTo("2.0");

        Element channel = (Element) rss.getElementsByTagName("channel").item(0);
        assertThat(childText(channel, "title")).isEqualTo("Fathom 精选 AI 工程信号");
        assertThat(childText(channel, "link")).isEqualTo("https://radar.manbangbang.com/");
        assertThat(childText(channel, "description"))
                .isEqualTo("Fathom AI 工程与开发者信号雷达精选流：AI 验货打分、大白话中文拆解与双语摘要。");
        assertThat(childText(channel, "language")).isEqualTo("zh-CN");

        NodeList itemNodes = channel.getElementsByTagName("item");
        assertThat(itemNodes.getLength()).isEqualTo(2);

        // Ordered by COALESCE(published_at, fetched_at) DESC: item 102 (May 6) before item 101 (May 5)
        Element firstItem = (Element) itemNodes.item(0);
        assertThat(childText(firstItem, "title")).isEqualTo("[88分] FlashMLA 核函数 H800 吞吐基准");
        assertThat(childText(firstItem, "link")).isEqualTo("https://radar.manbangbang.com/items/102");
        assertThat(childText(firstItem, "guid")).isEqualTo("https://example.com/flashmla");
        assertThat(childText(firstItem, "comments")).isEqualTo("https://radar.manbangbang.com/items/102");
        assertThat(childText(firstItem, "pubDate")).isEqualTo("Wed, 06 May 2026 14:15:00 GMT");
        assertThat(childText(firstItem, "pubDate")).matches(RFC_2822_UTC_PATTERN);
        assertThat(childText(firstItem, "description"))
                .contains("<p>在 H800 上实现 2.4 倍解码吞吐提升。</p>")
                .contains("<li>FP8 KV 缓存优化</li>")
                .contains("<p>来源：AI Engineering · AI 评分 88/100 · <a href=\"https://radar.manbangbang.com/items/102\">在 Fathom 查看双语拆解与相关动态</a> · <a href=\"https://example.com/flashmla\">查看原文</a></p>");

        Element secondItem = (Element) itemNodes.item(1);
        assertThat(childText(secondItem, "title")).isEqualTo("[94分] MCP <沙箱> & \"智能体\" 隔离框架");
        assertThat(childText(secondItem, "link")).isEqualTo("https://radar.manbangbang.com/items/101");
        assertThat(childText(secondItem, "guid")).isEqualTo("https://example.com/mcp?a=1&b=2");
        assertThat(childText(secondItem, "comments")).isEqualTo("https://radar.manbangbang.com/items/101");
        assertThat(childText(secondItem, "pubDate")).isEqualTo("Tue, 05 May 2026 08:30:00 GMT");
        assertThat(childText(secondItem, "pubDate")).matches(RFC_2822_UTC_PATTERN);
        assertThat(childTexts(secondItem, "category")).containsExactly("ai_agent", "mcp", "security&ops");
        assertThat(childText(secondItem, "description"))
                .contains("<p>用 &lt;严格&gt; 策略隔离工具调用 &amp; 权限边界。</p>")
                .contains("<li>零信任 &lt;shell&gt; 隔离</li>")
                .contains("<li>支持 A &amp; B 工作流</li>")
                .contains("<li>低开销策略拦截</li>")
                .doesNotContain("超出3条应被截断")
                .contains("来源：Agent &amp; &lt;Ops&gt; Radar · AI 评分 94/100 · <a href=\"https://radar.manbangbang.com/items/101\">在 Fathom 查看双语拆解与相关动态</a> · <a href=\"https://example.com/mcp?a=1&amp;b=2\">查看原文</a>");

        // 2. lang=en returns English titles, [score/100], English summaries/highlights & English backlink
        ResponseEntity<byte[]> enRes = controller.getCuratedRssFeed(
                null, null, null, "en-US", null, new MockHttpServletRequest("GET", "/api/feed.xml")
        );
        String enXml = new String(enRes.getBody(), StandardCharsets.UTF_8);
        assertThat(enXml).doesNotContain("开源").doesNotContainIgnoringCase("open-source").doesNotContainIgnoringCase("ljbclannad");
        Document enDoc = parseXmlStrictly(enXml);
        Element enChannel = (Element) enDoc.getDocumentElement().getElementsByTagName("channel").item(0);
        assertThat(childText(enChannel, "title")).isEqualTo("Fathom — Curated AI & Developer Signals");
        assertThat(childText(enChannel, "description"))
                .isEqualTo("Curated high-signal AI engineering, agent, and developer feed verified by Fathom.");
        assertThat(childText(enChannel, "language")).isEqualTo("en");
        NodeList enItems = enChannel.getElementsByTagName("item");
        assertThat(enItems.getLength()).isEqualTo(2);
        Element enFirst = (Element) enItems.item(0);
        assertThat(childText(enFirst, "title")).isEqualTo("[88/100] FlashMLA Kernel Benchmarks on H800");
        assertThat(childText(enFirst, "link")).isEqualTo("https://radar.manbangbang.com/items/102");
        assertThat(childText(enFirst, "guid")).isEqualTo("https://example.com/flashmla");
        assertThat(childText(enFirst, "comments")).isEqualTo("https://radar.manbangbang.com/items/102");
        assertThat(childText(enFirst, "description"))
                .contains("<p>Delivers 2.4x decode throughput on H800.</p>")
                .contains("<li>FP8 KV cache</li>")
                .contains("<p>Source: AI Engineering · Score 88/100 · <a href=\"https://radar.manbangbang.com/items/102\">Read full bilingual breakdown on Fathom</a> · <a href=\"https://example.com/flashmla\">Original source</a></p>");
        Element enSecond = (Element) enItems.item(1);
        assertThat(childText(enSecond, "title")).isEqualTo("[94/100] MCP <Sandbox> & \"Agent\" Isolation Harness");
        assertThat(childText(enSecond, "link")).isEqualTo("https://radar.manbangbang.com/items/101");
        assertThat(childText(enSecond, "description"))
                .contains("Isolates tool calls with &lt;strict&gt; sandboxing &amp; policy checks.")
                .contains("<li>Zero-trust &lt;shell&gt; isolation</li>")
                .contains("<a href=\"https://example.com/mcp?a=1&amp;b=2\">Original source</a>")
                .doesNotContain("Fourth highlight truncated");

        // 3. Keyword filter (?q=mcp) filters across title/titleZh/titleEn/summary/oneLiner/tags/sourceName
        ResponseEntity<byte[]> qZhRes = controller.getCuratedRssFeed(
                null, null, null, "zh-CN", "  mcp  ", new MockHttpServletRequest("GET", "/api/feed.xml")
        );
        String qZhXml = new String(qZhRes.getBody(), StandardCharsets.UTF_8);
        Document qZhDoc = parseXmlStrictly(qZhXml);
        Element qZhChannel = (Element) qZhDoc.getDocumentElement().getElementsByTagName("channel").item(0);
        assertThat(childText(qZhChannel, "title")).isEqualTo("Fathom 精选 AI 工程信号 · 关键词: mcp");
        assertThat(qZhXml).contains("href=\"https://radar.manbangbang.com/api/feed.xml?q=mcp\"");
        NodeList qZhItems = qZhChannel.getElementsByTagName("item");
        assertThat(qZhItems.getLength()).isEqualTo(1);
        assertThat(childText((Element) qZhItems.item(0), "title")).isEqualTo("[94分] MCP <沙箱> & \"智能体\" 隔离框架");

        // Keyword filter matching source name + lang=en
        ResponseEntity<byte[]> qEnSourceRes = controller.getCuratedRssFeed(
                null, null, null, "en", "ai engineering", new MockHttpServletRequest("GET", "/api/feed.xml")
        );
        String qEnSourceXml = new String(qEnSourceRes.getBody(), StandardCharsets.UTF_8);
        Document qEnSourceDoc = parseXmlStrictly(qEnSourceXml);
        Element qEnSourceChannel = (Element) qEnSourceDoc.getDocumentElement().getElementsByTagName("channel").item(0);
        assertThat(childText(qEnSourceChannel, "title"))
                .isEqualTo("Fathom — Curated AI & Developer Signals · Query: ai engineering");
        assertThat(qEnSourceXml).contains("href=\"https://radar.manbangbang.com/api/feed.xml?lang=en&amp;q=ai%20engineering\"");
        NodeList qEnSourceItems = qEnSourceChannel.getElementsByTagName("item");
        assertThat(qEnSourceItems.getLength()).isEqualTo(1);
        assertThat(childText((Element) qEnSourceItems.item(0), "title")).isEqualTo("[88/100] FlashMLA Kernel Benchmarks on H800");

        // 4. Pack-scoped + custom minScore=70 returns both ai_agent items >= 70 (103 and 101)
        ResponseEntity<byte[]> packRes = controller.getCuratedRssFeed(
                "ai_agent", "70", "10", "en", null, new MockHttpServletRequest("GET", "/api/feed.xml")
        );
        Document packDoc = parseXmlStrictly(new String(packRes.getBody(), StandardCharsets.UTF_8));
        Element packChannel = (Element) packDoc.getDocumentElement().getElementsByTagName("channel").item(0);
        assertThat(childText(packChannel, "title")).isEqualTo("Fathom — AI Agent / Skill / Harness");
        NodeList packItems = packChannel.getElementsByTagName("item");
        assertThat(packItems.getLength()).isEqualTo(2);
        assertThat(childText((Element) packItems.item(0), "title")).isEqualTo("[70/100] Medium Signal Post");
        assertThat(childText((Element) packItems.item(1), "title")).isEqualTo("[94/100] MCP <Sandbox> & \"Agent\" Isolation Harness");

        // 5. Pack-scoped zh title & oss_design never claims Fathom is open-source
        ResponseEntity<byte[]> ossPackRes = controller.getCuratedRssFeed(
                "oss_design", null, null, "zh", null, new MockHttpServletRequest("GET", "/api/feed.xml")
        );
        String ossPackXml = new String(ossPackRes.getBody(), StandardCharsets.UTF_8);
        assertThat(ossPackXml).doesNotContain("开源").doesNotContainIgnoringCase("open-source").doesNotContainIgnoringCase("ljbclannad");
        assertThat(ossPackXml).contains("<title>Fathom 精选 AI 工程信号 · Show HN &amp; OSS Design</title>");

        // 6. Null score omits score prefix cleanly
        ItemEntity nullScoreEntity = new ItemEntity();
        nullScoreEntity.setId(199L);
        nullScoreEntity.setTitle("Unscored Signal");
        nullScoreEntity.setCanonicalUrl("https://example.com/unscored");
        nullScoreEntity.setPublishedAt(OffsetDateTime.parse("2026-05-07T12:00:00Z"));
        ItemAnalysisEntity nullScoreAnalysis = new ItemAnalysisEntity();
        nullScoreAnalysis.setItemId(199L);
        nullScoreAnalysis.setScore(null);
        nullScoreAnalysis.setTitleZh("无评分信号");
        nullScoreAnalysis.setOneLiner("Fallback summary");
        String nullScoreXml = rssFeedService.buildRssXml(
                List.of(dev.fathom.dto.ApiDtos.toCard(nullScoreEntity, agentSource, nullScoreAnalysis, null)),
                null, 0, 30, "zh", null, "https://radar.manbangbang.com", OffsetDateTime.parse("2026-05-07T12:00:00Z")
        );
        Document nullScoreDoc = parseXmlStrictly(nullScoreXml);
        Element nullScoreItem = (Element) nullScoreDoc.getElementsByTagName("item").item(0);
        assertThat(childText(nullScoreItem, "title")).isEqualTo("无评分信号");
        assertThat(childText(nullScoreItem, "description")).doesNotContain("AI 评分");

        // Parameter normalization & clamping checks
        assertThat(RssFeedService.parseMinScore(null)).isEqualTo(75);
        assertThat(RssFeedService.parseMinScore("bad")).isEqualTo(75);
        assertThat(RssFeedService.parseMinScore("-10")).isEqualTo(0);
        assertThat(RssFeedService.parseMinScore("150")).isEqualTo(100);
        assertThat(RssFeedService.parseLimit(null)).isEqualTo(30);
        assertThat(RssFeedService.parseLimit("0")).isEqualTo(1);
        assertThat(RssFeedService.parseLimit("250")).isEqualTo(100);
        assertThat(RssFeedService.normalizeLang(null)).isEqualTo("zh");
        assertThat(RssFeedService.normalizeLang("zh-CN")).isEqualTo("zh");
        assertThat(RssFeedService.normalizeLang("EN")).isEqualTo("en");
        assertThat(RssFeedService.normalizeLang("en-US")).isEqualTo("en");
        assertThat(RssFeedService.normalizeQuery("   ")).isNull();
        assertThat(RssFeedService.normalizeQuery("a".repeat(120))).hasSize(80);
    }

    @Test
    void filtersKeywordAcrossAllEightIndexedFieldsCaseInsensitively() {
        FathomProperties props = new FathomProperties();
        RssFeedService rssFeedService = new RssFeedService(props, sourceMapper, itemMapper, analysisMapper);

        SourceEntity src = new SourceEntity();
        src.setId(10L);
        src.setPackCode("ai_agent");
        src.setName("Anthropic Engineering Blog");

        ItemEntity item = new ItemEntity();
        item.setId(201L);
        item.setSourceId(10L);
        item.setTitle("Original English Title Alpha");
        item.setCanonicalUrl("https://example.com/201");
        item.setPublishedAt(OffsetDateTime.parse("2026-05-08T10:00:00Z"));

        ItemAnalysisEntity analysis = new ItemAnalysisEntity();
        analysis.setItemId(201L);
        analysis.setScore(90);
        analysis.setVerdict("must_read");
        analysis.setTitleZh("中文标题贝塔");
        analysis.setTitleEn("Localized Title Gamma");
        analysis.setSummaryZh("中文摘要德尔塔");
        analysis.setSummaryEn("English Summary Epsilon");
        analysis.setOneLiner("OneLiner Zeta");
        analysis.setTagsJson(List.of("mcp-server", "eta-tag"));

        when(sourceMapper.selectList(any())).thenReturn(List.of(src));
        when(itemMapper.selectList(any())).thenReturn(List.of(item));
        when(analysisMapper.selectList(any())).thenReturn(List.of(analysis));

        for (String keyword : List.of(
                "ALPHA", "贝塔", "gamma", "德尔塔", "EPSILON", "zeta", "ETA-TAG", "anthropic engineering"
        )) {
            assertThat(rssFeedService.selectCuratedItems(null, 75, 30, keyword))
                    .as("keyword=%s should match", keyword)
                    .hasSize(1);
        }
        assertThat(rssFeedService.selectCuratedItems(null, 75, 30, "nonexistent-xyz")).isEmpty();
    }

    @Test
    void clampsOlderThanDaysDelegatesToSafeDeleteSqlAndRunsScheduledCleanupBestEffort() throws Exception {
        FathomProperties props = new FathomProperties();
        PipelineOrchestrator orchestrator = new PipelineOrchestrator(
                props, sourceMapper, itemMapper, analysisMapper, List.of(),
                gitHubInspector, verificationAnalyzer, snapshotStorage, RestClient.builder().build()
        );
        SourceController sourceController = new SourceController(
                sourceMapper, queryService, orchestrator, rssProbeService, opmlService
        );

        assertThat(PipelineOrchestrator.normalizeCleanupOlderThanDays(null)).isEqualTo(30);
        assertThat(PipelineOrchestrator.normalizeCleanupOlderThanDays(1)).isEqualTo(7);
        assertThat(PipelineOrchestrator.normalizeCleanupOlderThanDays(7)).isEqualTo(7);
        assertThat(PipelineOrchestrator.normalizeCleanupOlderThanDays(45)).isEqualTo(45);
        assertThat(PipelineOrchestrator.normalizeCleanupOlderThanDays(999)).isEqualTo(365);

        when(itemMapper.deleteOldSkipNoiseItems(30)).thenReturn(12);
        when(itemMapper.deleteOldSkipNoiseItems(7)).thenReturn(4);
        when(itemMapper.deleteOldSkipNoiseItems(365)).thenReturn(0);

        CleanupItemsResponse defaultRes = sourceController.cleanupOldNoise(null);
        assertThat(defaultRes).isEqualTo(new CleanupItemsResponse(12, 30));

        CleanupItemsResponse clampedLow = sourceController.cleanupOldNoise(new CleanupItemsRequest(2));
        assertThat(clampedLow).isEqualTo(new CleanupItemsResponse(4, 7));

        CleanupItemsResponse clampedHigh = sourceController.cleanupOldNoise(new CleanupItemsRequest(999));
        assertThat(clampedHigh).isEqualTo(new CleanupItemsResponse(0, 365));

        verify(itemMapper).deleteOldSkipNoiseItems(30);
        verify(itemMapper).deleteOldSkipNoiseItems(7);
        verify(itemMapper).deleteOldSkipNoiseItems(365);

        // Verify ItemMapper @Delete SQL encodes all 3 safety guarantees
        Method deleteMethod = ItemMapper.class.getMethod("deleteOldSkipNoiseItems", int.class);
        Delete deleteAnnotation = deleteMethod.getAnnotation(Delete.class);
        assertThat(deleteAnnotation).isNotNull();
        String sql = String.join("\n", deleteAnnotation.value());
        assertThat(sql)
                .contains("COALESCE(i.published_at, i.fetched_at)")
                .contains("LOWER(ia.verdict) = 'skip'")
                .contains("NOT EXISTS")
                .contains("user_notes")
                .contains("is_bookmarked = TRUE")
                .contains("COALESCE(TRIM(un.note_markdown), '') <> ''");

        // Scheduled cleanup respects scheduler.enabled and swallows errors best-effort
        props.getScheduler().setEnabled(false);
        orchestrator.scheduledNoiseCleanup();
        verify(itemMapper, times(1)).deleteOldSkipNoiseItems(30);

        props.getScheduler().setEnabled(true);
        when(itemMapper.deleteOldSkipNoiseItems(30)).thenThrow(new RuntimeException("Transient DB error"));
        orchestrator.scheduledNoiseCleanup();
        verify(itemMapper, times(2)).deleteOldSkipNoiseItems(30);
    }

    @Test
    void allowsPublicGetFeedXmlAndProtectsPostSourcesCleanupForAdminOnly() throws Exception {
        FathomProperties props = new FathomProperties();
        AdminTokenService tokenService = new AdminTokenService(props, new ObjectMapper());
        AdminAuthFilter filter = new AdminAuthFilter(tokenService, new ObjectMapper());

        String adminJwt = tokenService.issueToken(new AuthenticatedUser(1L, "admin", "Admin", null, "ADMIN")).token();
        String userJwt = tokenService.issueToken(new AuthenticatedUser(2L, "alice", "Alice", null, "USER")).token();

        // Public GET /api/feed.xml open for anon, USER, ADMIN
        assertThat(runFilter(filter, "GET", "/api/feed.xml", null).getStatus()).isEqualTo(200);
        assertThat(runFilter(filter, "GET", "/api/feed.xml", userJwt).getStatus()).isEqualTo(200);
        assertThat(runFilter(filter, "GET", "/api/feed.xml", adminJwt).getStatus()).isEqualTo(200);

        // Admin-only POST /api/sources/cleanup: 401 anon, 403 USER, 200 ADMIN
        assertThat(runFilter(filter, "POST", "/api/sources/cleanup", null).getStatus()).isEqualTo(401);
        assertThat(runFilter(filter, "POST", "/api/sources/cleanup", userJwt).getStatus()).isEqualTo(403);
        assertThat(runFilter(filter, "POST", "/api/sources/cleanup", adminJwt).getStatus()).isEqualTo(200);
    }

    private MockHttpServletResponse runFilter(AdminAuthFilter filter, String method, String path, String bearerToken) throws Exception {
        MockHttpServletRequest req = new MockHttpServletRequest(method, path);
        if (bearerToken != null) {
            req.addHeader("Authorization", "Bearer " + bearerToken);
        }
        MockHttpServletResponse res = new MockHttpServletResponse();
        filter.doFilter(req, res, new MockFilterChain());
        return res;
    }

    private static String childText(Element parent, String tagName) {
        NodeList list = parent.getElementsByTagName(tagName);
        return list.getLength() > 0 ? list.item(0).getTextContent() : "";
    }

    private static List<String> childTexts(Element parent, String tagName) {
        NodeList list = parent.getElementsByTagName(tagName);
        List<String> out = new ArrayList<>();
        for (int i = 0; i < list.getLength(); i++) {
            out.add(list.item(i).getTextContent());
        }
        return out;
    }
}
