package dev.fathom.service.collector;

import dev.fathom.entity.SourceEntity;

import java.util.List;

public interface SignalCollector {

    boolean supports(String sourceType);

    List<CollectedSignal> collect(SourceEntity source);
}
