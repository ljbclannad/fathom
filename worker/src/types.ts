export interface WorkerEnv {
  ASSETS: Fetcher;
  /** Cloudflare D1 primary storage binding (configured in wrangler.toml). */
  DB?: D1Database;
  FATHOM_ADMIN_PASSWORD?: string;
  FATHOM_AUTH_JWT_SECRET?: string;
  FATHOM_AUTH_TOKEN_TTL_HOURS?: string;
  FATHOM_LLM_BASE_URL?: string;
  FATHOM_LLM_API_KEY?: string;
  FATHOM_LLM_MODEL?: string;
  FATHOM_ANALYSIS_LANGUAGE?: string;
  FATHOM_DIGEST_HOURS?: string;
  FATHOM_CRON_BATCH_SIZE?: string;
  FATHOM_CRON_MAX_NEW_ITEMS?: string;
  FATHOM_GITHUB_TOKEN?: string;
  FATHOM_GITHUB_OAUTH_CLIENT_ID?: string;
  FATHOM_GITHUB_OAUTH_CLIENT_SECRET?: string;
  FATHOM_GITHUB_OAUTH_CALLBACK_URL?: string;
  FATHOM_FRONTEND_BASE_URL?: string;
  FATHOM_ADMIN_GITHUB_LOGINS?: string;
  FATHOM_CORS_ALLOWED_ORIGINS?: string;
  INDEXNOW_KEY?: string;
  INDEXNOW_ENABLED?: string;
}

export interface AuthUser {
  id: number;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  role: 'USER' | 'ADMIN';
}

export interface AuthTokenClaims {
  userId: number;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  sub: string;
  role: 'USER' | 'ADMIN';
  iat: number;
  exp: number;
  expiresAt: string;
}

export type AppEnv = {
  Bindings: WorkerEnv;
  Variables: {
    user: AuthUser | null;
    tokenClaims?: AuthTokenClaims | null;
  };
};

// --- Security & Analysis DTOs (matching frontend/src/types.ts) ---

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
  titleZh: string | null;
  titleEn: string | null;
  summaryZh: string | null;
  summaryEn: string | null;
  highlightsZh: string[];
  highlightsEn: string[];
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
  noteMarkdown: string | null;
  updatedAt: string | null;
}

export interface RelatedSignal {
  id: number;
  sourceId: number | null;
  sourceName: string;
  provenance: string;
  title: string;
  titleZh: string | null;
  canonicalUrl: string;
  publishedAt: string;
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
  titleZh: string | null;
  titleEn: string | null;
  summaryZh: string | null;
  summaryEn: string | null;
  highlightsZh: string[];
  highlightsEn: string[];
  author: string;
  rawSummary: string;
  metadata: Record<string, unknown>;
  status: string;
  publishedAt: string;
  fetchedAt: string;
  analysis: Analysis | null;
  note: Note;
  eventKey: string | null;
  resonanceCount: number;
  resonanceBoost: number;
  relatedSignals: RelatedSignal[];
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
  issue?: 'source';
  status?: 'ok' | 'partial' | 'error';
  retries?: number;
  triggered: boolean;
  alreadyRunning: boolean;
  sourcesProcessed: number;
  itemsDiscovered: number;
  itemsAnalyzed: number;
  newPublicItemIds?: number[];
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
  timestamp: string;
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
  requested: number;
  processed: number;
  updated: number;
  failed: number;
  remaining: number;
  remainingMissingBilingual: number;
  errors: string[];
}

export interface CleanupItemsRequest {
  olderThanDays?: number;
}

export interface CleanupItemsResponse {
  deletedItems: number;
  olderThanDays: number;
}

export interface UpdateNoteRequest {
  isBookmarked?: boolean;
  isRead?: boolean;
  noteMarkdown?: string;
}

export interface MarkReadRequest {
  packCode?: string | null;
  sourceId?: number | null;
  itemIds?: number[] | null;
  read?: boolean | null;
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

export interface DigestTopItem {
  itemId: number;
  title: string;
  verdict: string;
  score: number;
  oneLiner: string;
  canonicalUrl: string;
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

export type ModelPlatform = 'web' | 'mobile' | 'desktop' | 'api';

export type ModelCatalogSource = 'curated' | 'auto_item' | 'auto_openrouter' | 'auto_merged' | string;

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

export interface ModelCatalogItem {
  slug: string;
  name: string;
  vendor: string;
  vendorBadge: string;
  vendorColor: string;
  releasedAt: string;
  isNew: boolean;
  category: ModelCategoryCode;
  categories: ModelCategoryCode[];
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

export interface ModelCategoryCount {
  code: ModelCategoryCode;
  count: number;
}

export interface ModelCatalogQuery {
  category?: string | null;
  access?: string | null;
  freeOnly?: string | boolean | null;
  newOnly?: string | boolean | null;
  q?: string | null;
}

export interface ModelCatalogResponse {
  updatedAt: string;
  total: number;
  newCount: number;
  categories: ModelCategoryCount[];
  models: ModelCatalogItem[];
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
  enabled?: boolean;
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

// --- Pipeline Shared Interfaces (consumed by cf-worker-pipeline) ---

export interface CollectedCandidate {
  canonicalUrl: string;
  contentType: string;
  provenance: string;
  title: string;
  author?: string | null;
  rawSummary?: string | null;
  rawContent?: string | null;
  metadata?: Record<string, unknown>;
  publishedAt?: string | null;
}

export interface AnalysisResult {
  oneLiner: string;
  titleZh: string | null;
  titleEn: string | null;
  summaryZh: string | null;
  summaryEn: string | null;
  highlightsZh: string[];
  highlightsEn: string[];
  verdict: 'must_read' | 'skim' | 'skip' | string;
  score: number;
  highlights: string[];
  fitScenarios: string;
  tags: string[];
  securityReport: SecurityReport;
  modelName: string;
  analyzedAt?: string;
}

// --- Starter Pack Catalog ---

export const PACK_CATALOG: Record<string, { name: string; subtitle: string }> = {
  ai_agent: {
    name: 'AI Agent / Skill / Harness',
    subtitle: 'Portable SKILL.md modules, MCP servers, coding agents, and execution harnesses.',
  },
  ai_engineering: {
    name: 'AI Engineering',
    subtitle: 'Production LLM engineering blogs, evals, context budgets, and high-signal HN threads.',
  },
  oss_design: {
    name: 'Show HN & OSS Design',
    subtitle: 'Crafted developer tools, Show HN launches, and fast-growing open-source architectures.',
  },
};
