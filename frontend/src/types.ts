export interface SecurityFinding {
  rule_id: string;
  severity: 'low' | 'medium' | 'high' | string;
  title: string;
  evidence: string;
  recommendation: string;
}

export interface SecurityReport {
  risk_level: 'low' | 'medium' | 'high' | string;
  has_skill_md: boolean;
  findings: SecurityFinding[];
}

export interface Analysis {
  oneLiner: string;
  verdict: 'must_read' | 'skim' | 'skip' | string;
  score: number;
  highlights: string[];
  fitScenarios: string;
  tags: string[];
  securityReport: SecurityReport;
  modelName: string;
  analyzedAt: string;
}

export interface Note {
  isBookmarked: boolean;
  isRead: boolean;
  noteMarkdown: string;
  updatedAt: string | null;
}

export interface ItemCard {
  id: number;
  sourceId: number | null;
  sourceName: string;
  packCode: string;
  canonicalUrl: string;
  contentType: string;
  provenance: string;
  title: string;
  author: string;
  rawSummary: string;
  metadata: Record<string, unknown>;
  status: string;
  publishedAt: string;
  fetchedAt: string;
  analysis: Analysis | null;
  note: Note;
}

export interface ItemDetail extends ItemCard {
  rawContent: string;
}

export interface SourceItem {
  id: number;
  packCode: string;
  sourceType: string;
  name: string;
  endpoint: string;
  configJson: Record<string, unknown>;
  fetchIntervalMin: number;
  enabled: boolean;
  lastFetchedAt: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PackSummary {
  code: string;
  name: string;
  subtitle: string;
  totalSources: number;
  enabledSources: number;
  itemCount: number;
  enabled: boolean;
}

export interface FetchRunSummary {
  triggered: boolean;
  alreadyRunning: boolean;
  sourcesProcessed: number;
  itemsDiscovered: number;
  itemsAnalyzed: number;
  errors: string[];
}

export interface AuthStatus {
  authenticated: boolean;
  role: string;
  expiresAt: string | null;
}

export interface HealthStatus {
  status: string;
  database: string;
  llmMode: string;
  storageBackend: string;
  pipelineRunning: boolean;
  virtualThread: boolean;
}
