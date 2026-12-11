package dev.fathom.service;

import dev.fathom.dto.ApiDtos.OpmlImportResponse;
import dev.fathom.entity.SourceEntity;
import dev.fathom.mapper.SourceMapper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.util.ArrayList;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class OpmlServiceTest {

    @Mock
    private SourceMapper sourceMapper;

    @Test
    void exportAndImportRoundTripPreservesPacksAndEscapesXml() {
        OpmlService service = new OpmlService(sourceMapper);

        SourceEntity s1 = new SourceEntity();
        s1.setId(1L);
        s1.setPackCode("ai_engineering");
        s1.setSourceType("rss");
        s1.setName("Simon Willison's Weblog & Notes");
        s1.setEndpoint("https://simonwillison.net/atom/everything/");

        SourceEntity s2 = new SourceEntity();
        s2.setId(2L);
        s2.setPackCode("oss_design");
        s2.setSourceType("rss");
        s2.setName("Rust <Systems> Blog");
        s2.setEndpoint("https://blog.rust-lang.org/feed.xml");

        String opmlXml = service.buildOpmlXml(List.of(s1, s2));

        assertThat(opmlXml).contains("<opml version=\"2.0\">");
        assertThat(opmlXml).contains("Simon Willison's Weblog &amp; Notes");
        assertThat(opmlXml).contains("https://simonwillison.net/atom/everything/");
        assertThat(opmlXml).contains("https://blog.rust-lang.org/feed.xml");

        when(sourceMapper.selectList(null)).thenReturn(List.of());
        when(sourceMapper.insert(any(SourceEntity.class))).thenReturn(1);

        OpmlImportResponse result = service.importOpml(opmlXml, "ai_agent");

        assertThat(result.importedCount()).isEqualTo(2);
        assertThat(result.skippedCount()).isZero();
        assertThat(result.sources()).hasSize(2);
        assertThat(result.sources().get(0).getPackCode()).isEqualTo("ai_engineering");
        assertThat(result.sources().get(0).getName()).isEqualTo("Simon Willison's Weblog & Notes");
        assertThat(result.sources().get(1).getPackCode()).isEqualTo("oss_design");
        assertThat(result.sources().get(1).getName()).isEqualTo("Rust <Systems> Blog");
        verify(sourceMapper, times(2)).insert(any(SourceEntity.class));
    }

    @Test
    void rejectsXxeAndDoctypePayloadsSafely() {
        OpmlService service = new OpmlService(sourceMapper);

        String xxePayload = """
                <?xml version="1.0" encoding="UTF-8"?>
                <!DOCTYPE opml [
                  <!ENTITY xxe SYSTEM "file:///etc/passwd">
                ]>
                <opml version="2.0">
                  <body>
                    <outline text="&xxe;" xmlUrl="https://example.com/feed.xml" />
                  </body>
                </opml>
                """;

        assertThatThrownBy(() -> service.importOpml(xxePayload, "ai_engineering"))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("Invalid or unsafe OPML XML");

        verifyNoInteractions(sourceMapper);
    }

    @Test
    void deduplicatesAgainstDatabaseAndWithinOpmlAndAppliesDefaultPack() {
        OpmlService service = new OpmlService(sourceMapper);

        SourceEntity existing = new SourceEntity();
        existing.setId(10L);
        existing.setEndpoint("https://existing.dev/rss.xml");
        when(sourceMapper.selectList(null)).thenReturn(List.of(existing));

        List<SourceEntity> inserted = new ArrayList<>();
        when(sourceMapper.insert(any(SourceEntity.class))).thenAnswer(inv -> {
            SourceEntity e = inv.getArgument(0);
            inserted.add(e);
            return 1;
        });

        String opml = """
                <?xml version="1.0" encoding="UTF-8"?>
                <opml version="2.0">
                  <body>
                    <outline text="My Custom Folder">
                      <outline type="rss" text="Already Exists" xmlUrl="https://existing.dev/rss.xml"/>
                      <outline type="rss" text="New Engineering Feed" xmlUrl="https://newblog.dev/atom.xml"/>
                      <outline type="rss" text="Duplicate In File" xmlUrl="https://newblog.dev/atom.xml"/>
                      <outline type="rss" text="Invalid Scheme" xmlUrl="file:///etc/hosts"/>
                    </outline>
                  </body>
                </opml>
                """;

        OpmlImportResponse response = service.importOpml(opml, "oss_design");

        assertThat(response.importedCount()).isEqualTo(1);
        assertThat(response.skippedCount()).isEqualTo(3);
        assertThat(inserted).hasSize(1);

        ArgumentCaptor<SourceEntity> captor = ArgumentCaptor.forClass(SourceEntity.class);
        verify(sourceMapper, times(1)).insert(captor.capture());
        assertThat(captor.getValue().getEndpoint()).isEqualTo("https://newblog.dev/atom.xml");
        assertThat(captor.getValue().getPackCode()).isEqualTo("oss_design");
        assertThat(captor.getValue().getSourceType()).isEqualTo("rss");
        assertThat(captor.getValue().getName()).isEqualTo("New Engineering Feed");
    }
}
