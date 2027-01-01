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
  titleZh?: string | null;
  titleEn?: string | null;
  summaryZh?: string | null;
  summaryEn?: string | null;
  highlightsZh?: string[];
  highlightsEn?: string[];
  verdict: 'must_read' | 'skim' | 'skip' | string;
  score: number;
  highlights: string[];
  fitScenarios: string;
  tags: string[];
  securityReport: SecurityReport;
  modelName: string;
  analyzedAt: string;
}

export type ItemAnalysis = Analysis;

export interface Note {
  isBookmarked: boolean;
  isRead: boolean;
  noteMarkdown: string;
  updatedAt: string | null;
}

export interface RelatedSignal {
  id: number;
  sourceId: number | null;
  sourceName: string;
  provenance: string;
  title: string;
  titleZh?: string | null;
  canonicalUrl: string;
  publishedAt: string | null;
  score: number | null;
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
  titleZh?: string | null;
  titleEn?: string | null;
  summaryZh?: string | null;
  summaryEn?: string | null;
  highlightsZh?: string[];
  highlightsEn?: string[];
  author: string;
  rawSummary: string;
  metadata: Record<string, unknown>;
  status: string;
  publishedAt: string;
  fetchedAt: string;
  analysis: Analysis | null;
  note: Note;
  eventKey?: string | null;
  resonanceCount?: number;
  resonanceBoost?: number;
  relatedSignals?: RelatedSignal[];
}

export interface ItemDetail extends ItemCard {
  rawContent: string;
}

export type SourceType =
  | 'rss'
  | 'github_release'
  | 'github_search'
  | 'hn'
  | 'hf_papers'
  | 'web_index'
  | string;

export interface SourceItem {
  id: number;
  packCode: string;
  sourceType: SourceType;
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
  status?: 'ok' | 'partial' | 'error';
  retries?: number;
  triggered: boolean;
  alreadyRunning: boolean;
  sourcesProcessed: number;
  itemsDiscovered: number;
  itemsAnalyzed: number;
  errors: string[];
}

export interface UserProfile {
  id: number;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  role: 'ADMIN' | 'USER' | string;
}

export interface LoginResponse {
  token: string;
  user: UserProfile;
  expiresInSeconds: number;
  expiresAt: string;
  authenticated: boolean;
}

export interface AuthStatus {
  authenticated: boolean;
  githubOAuthEnabled: boolean;
  user: UserProfile | null;
  role: string;
  expiresAt: string | null;
}

export interface TaskStatus {
  issue?: string | null;
  runId?: string | null;
  retryAt?: string | null;
  exhausted?: number;
  task: 'fetch' | 'hourly' | 'models' | 'digest' | 'cleanup' | 'indexNow' | 'selfHeal';
  status: 'running' | 'ok' | 'partial' | 'error' | 'stale';
  updatedAt: string;
  lastSuccessAt: string | null;
  failures: number;
}

export interface HealthStatus {
  status: string;
  database: string;
  schemaVersion?: string | null;
  llmMode: string;
  storageBackend: string;
  pipelineRunning: boolean | null;
  tasks?: TaskStatus[];
  schedule?: { batchSize: number; maxNewItems: number; queued: number };
  virtualThread: boolean;
  timestamp?: string;
}

export interface PackStat {
  packCode: string;
  total: number;
  unread: number;
}

export interface SourceStat {
  sourceId: number;
  sourceName: string;
  packCode: string;
  total: number;
  unread: number;
}

export interface StatsSummary {
  totalItems: number;
  unreadItems: number;
  bookmarkedItems: number;
  todayItems: number;
  mustReadUnread: number;
  byPack: PackStat[];
  bySource: SourceStat[];
}

export interface TagStat {
  tag: string;
  count: number;
}

export interface ReanalyzeBatchRequest {
  limit?: number;
  minScore?: number;
  onlyNonChinese?: boolean;
  onlyMissingBilingual?: boolean;
}

export interface ReanalyzeBatchResponse {
  requested?: number;
  processed: number;
  updated: number;
  failed?: number;
  remaining: number;
  remainingMissingBilingual?: number;
  errors: string[];
}

export interface MarkReadRequest {
  packCode?: string | null;
  sourceId?: number | null;
  itemIds?: number[] | null;
  read: boolean;
}

export interface MarkReadResponse {
  updatedCount: number;
}

export interface FeedPreviewItem {
  title: string;
  url: string;
  publishedAt?: string;
}

export interface FeedProbeResult {
  inputUrl: string;
  feedUrl: string;
  title: string;
  feedType: string;
  previewItems: FeedPreviewItem[];
}

export interface OpmlImportResponse {
  importedCount: number;
  skippedCount: number;
  sources: SourceItem[];
}

export interface SourcesCleanupResponse {
  deletedItems: number;
  olderThanDays: number;
}

export interface DigestTopItem {
  itemId: number;
  title: string;
  titleZh?: string | null;
  titleEn?: string | null;
  verdict: string;
  score: number;
  oneLiner: string;
  canonicalUrl?: string;
  url?: string;
  sourceName?: string | null;
  packCode?: string | null;
  publishedAt?: string | null;
}

export interface DigestItem {
  id: number;
  digestDate: string;
  title: string;
  summaryMarkdown: string;
  itemCount: number;
  mustReadCount: number;
  topItems: DigestTopItem[];
  pushedAt: string | null;
  createdAt: string;
}

export type WebhookProvider = 'feishu' | 'generic' | 'slack' | 'discord';

export interface WebhookItem {
  id: number;
  name: string;
  provider: WebhookProvider;
  webhookUrl: string;
  enabled: boolean;
  lastPushedAt: string | null;
  lastStatus: string | null;
  lastError: string | null;
}

export interface WebhookUpsertPayload {
  id?: number;
  name: string;
  provider: WebhookProvider;
  webhookUrl: string;
  enabled: boolean;
}

export interface WebhookTestResult {
  ok: boolean;
  statusCode: number;
  message: string;
}

export interface ItemAskResponse {
  answer: string;
  modelName: string;
}

export interface WeeklyPackCount {
  packCode: string;
  count: number;
}

export interface WeeklyTopResponse {
  days: number;
  limit: number;
  pack: string | null;
  weekStart: string;
  weekEnd: string;
  generatedAt: string;
  totalSignals: number;
  mustReadCount: number;
  analyzedCount: number;
  packBreakdown: WeeklyPackCount[];
  items: ItemCard[];
}

export type ModelCategoryCode =
  | 'chat'
  | 'coding'
  | 'image_video'
  | 'voice_realtime'
  | 'computer_use';

export type ModelAccessType = 'direct_cn' | 'overseas';

export type ModelPricingTier = 'free' | 'freemium' | 'paid' | 'preview';

export type ModelPlatform = 'web' | 'mobile' | 'desktop' | 'api' | string;

export interface ConsumerModelCard {
  slug: string;
  name: string;
  vendor: string;
  vendorBadge: string;
  vendorColor: string;
  releasedAt: string;
  isNew: boolean;
  category: string;
  categories: string[];
  accessType: ModelAccessType;
  hasFreeTier: boolean;
  pricingTier: ModelPricingTier;
  officialUrl: string;
  platforms: ModelPlatform[];
  relatedItemId: number | null;
  taglineZh: string;
  taglineEn: string;
  whatItDoesZh: string;
  whatItDoesEn: string;
  highlightsZh: string[];
  highlightsEn: string[];
  howToUseZh: string;
  howToUseEn: string;
  priceSummaryZh: string;
  priceSummaryEn: string;
  priceDetailZh: string;
  priceDetailEn: string;
  bestForZh: string;
  bestForEn: string;
}

export interface ModelsCatalogCategoryCount {
  code: string;
  count: number;
}

export interface ModelsCatalogResponse {
  updatedAt: string;
  total: number;
  newCount: number;
  categories: ModelsCatalogCategoryCount[];
  models: ConsumerModelCard[];
}

export interface ModelsQueryParams {
  category?: 'all' | ModelCategoryCode;
  access?: 'all' | ModelAccessType;
  freeOnly?: boolean;
  newOnly?: boolean;
  q?: string;
}

export interface ModelsRefreshRunSummary {
  runDate: string;
  status: 'ok' | 'partial' | 'skipped' | 'error';
  seededCount: number;
  discoveredItemCandidates: number;
  discoveredOpenRouterCandidates: number;
  dedupedCandidates: number;
  llmCalled: boolean;
  llmModel: string | null;
  insertedCount: number;
  updatedCount: number;
  rejectedCount: number;
  totalCatalogModels: number;
  updatedAt: string;
  errorMessage?: string | null;
  errors: string[];
}
