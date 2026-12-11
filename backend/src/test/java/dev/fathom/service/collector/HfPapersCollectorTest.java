package dev.fathom.service.collector;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.web.client.RestClient;

import java.time.OffsetDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

class HfPapersCollectorTest {

    private final HfPapersCollector collector = new HfPapersCollector(
            RestClient.builder().build(),
            new ObjectMapper()
    );

    @Test
    void supportsHfPapersSourceType() {
        assertThat(collector.supports("hf_papers")).isTrue();
        assertThat(collector.supports("HF_PAPERS")).isTrue();
        assertThat(collector.supports("rss")).isFalse();
    }

    @Test
    void parsesFiltersSortsAndExtractsArxivAndGitHubMetadata() {
        String payload = """
                [
                  {
                    "paper": {
                      "id": "2612.01001",
                      "title": "Low Upvote Draft Paper",
                      "summary": "Should be filtered out because upvotes < 30.",
                      "upvotes": 12,
                      "publishedAt": "2026-12-10T00:00:00.000Z",
                      "authors": [{"name": "Alice Smith"}]
                    },
                    "numComments": 2
                  },
                  {
                    "paper": {
                      "id": "2612.07307",
                      "title": "GoodCodeBench: Evaluating Repository-Level Maintainability Agents",
                      "summary": "Benchmarks coding agents on real repository code reviews and long-horizon maintainability.",
                      "upvotes": 42,
                      "publishedAt": "2026-12-08T00:00:00.000Z",
                      "githubRepo": "https://github.com/PeiYangLiu/GoodCodeBench.git",
                      "projectPage": "https://peiyangliu.github.io/GoodCodeBench/",
                      "authors": [
                        {"name": "Peiyang Liu"},
                        {"name": "Liang Wang"},
                        {"name": "Nan Yang"},
                        {"name": "Wei Chen"},
                        {"name": "Jun Zhao"}
                      ],
                      "organization": {"fullname": "Peking University", "name": "PekingUniversity"}
                    },
                    "numComments": 7
                  },
                  {
                    "paper": {
                      "id": "2612.09999",
                      "title": "Sparse World Models for Real-Time Reasoning",
                      "summary": "A sparse architecture achieving 4x lower inference latency on multi-step benchmarks.",
                      "upvotes": 85,
                      "publishedAt": "2026-12-10T12:00:00.000Z",
                      "authors": [{"name": "Jane Doe"}, {"name": "John Roe"}]
                    },
                    "numComments": 19
                  },
                  {
                    "paper": {
                      "id": "2612.05555",
                      "title": "Boundary Threshold Paper",
                      "summary": "Exact minUpvotes boundary check.",
                      "upvotes": 30,
                      "publishedAt": "2026-12-09T06:00:00.000Z",
                      "authors": [{"name": "Min Author"}]
                    }
                  }
                ]
                """;

        List<CollectedSignal> signals = collector.parseDailyPapersResponse(payload, 30, 2, "article", "community");

        // Filtered out 12-upvote paper, sorted desc by upvotes (85, 42, 30), capped at maxItems=2
        assertThat(signals).hasSize(2);

        CollectedSignal top = signals.get(0);
        assertThat(top.canonicalUrl()).isEqualTo("https://huggingface.co/papers/2612.09999");
        assertThat(top.contentType()).isEqualTo("article");
        assertThat(top.provenance()).isEqualTo("community");
        assertThat(top.title()).isEqualTo("Sparse World Models for Real-Time Reasoning");
        assertThat(top.author()).isEqualTo("Jane Doe, John Roe");
        assertThat(top.publishedAt()).isEqualTo(OffsetDateTime.parse("2026-12-10T12:00:00Z"));
        assertThat(top.metadata())
                .containsEntry("upvotes", 85)
                .containsEntry("arxivId", "2612.09999")
                .containsEntry("arxivUrl", "https://arxiv.org/abs/2612.09999")
                .doesNotContainKey("githubRepo");

        CollectedSignal second = signals.get(1);
        assertThat(second.canonicalUrl()).isEqualTo("https://huggingface.co/papers/2612.07307");
        assertThat(second.author()).isEqualTo("Peiyang Liu, Liang Wang, Nan Yang, Wei Chen et al.");
        assertThat(second.metadata())
                .containsEntry("upvotes", 42)
                .containsEntry("arxivId", "2612.07307")
                .containsEntry("arxivUrl", "https://arxiv.org/abs/2612.07307")
                .containsEntry("githubRepo", "https://github.com/PeiYangLiu/GoodCodeBench")
                .containsEntry("organization", "Peking University");
        assertThat(second.rawContent()).contains("https://arxiv.org/abs/2612.07307");
        assertThat(second.rawContent()).contains("https://github.com/PeiYangLiu/GoodCodeBench");
    }

    @Test
    void includesBoundaryThresholdAndDeduplicatesIds() {
        String payload = """
                [
                  {
                    "paper": {
                      "id": "2612.05555",
                      "title": "Boundary Paper",
                      "summary": "Meets minUpvotes == 30.",
                      "upvotes": 30,
                      "publishedAt": "2026-12-09T06:00:00.000Z"
                    }
                  },
                  {
                    "paper": {
                      "id": "2612.05555",
                      "title": "Duplicate Boundary Paper",
                      "summary": "Should be deduplicated.",
                      "upvotes": 30
                    }
                  }
                ]
                """;

        List<CollectedSignal> signals = collector.parseDailyPapersResponse(payload, 30, 10, "article", "community");

        assertThat(signals).hasSize(1);
        assertThat(signals.get(0).title()).isEqualTo("Boundary Paper");
        assertThat(signals.get(0).author()).isEqualTo("Hugging Face Papers");
    }

    @Test
    void returnsEmptyOnBlankInput() {
        assertThat(collector.parseDailyPapersResponse("", 30, 10, "article", "community")).isEmpty();
        assertThat(collector.parseDailyPapersResponse(null, 30, 10, "article", "community")).isEmpty();
    }
}
