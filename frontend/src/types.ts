export interface ViralScoreBreakdown {
  star_growth: number;
  fork_progression: number;
  dev_activity: number;
  community_signals: number;
  relative_growth: number;
}

export interface ViralScoreResult {
  total_score: number;
  is_provisional: boolean;
  snapshot_count: number;
  breakdown: ViralScoreBreakdown;
  explanations: Record<string, string>;
  methodology_note?: string;
}

export interface RepositorySummary {
  id: number;
  full_name: string;
  name: string;
  owner: string;
  description: string | null;
  html_url: string;
  language: string | null;
  topics: string[];
  stars: number;
  forks: number;
  open_issues: number;
  watchers: number;
  license_name: string | null;
  default_branch: string;
  created_at: string | null;
  updated_at: string | null;
  pushed_at: string | null;
  last_synced_at: string;
  viral_score: ViralScoreResult | null;
}

export interface SnapshotPoint {
  stars: number;
  forks: number;
  open_issues: number;
  watchers: number;
  recorded_at: string;
}

export interface TrendingResponse {
  items: RepositorySummary[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
  last_synced_at: string | null;
  offline_mode: boolean;
  available_languages: string[];
  available_categories: string[];
}

export interface RepositorySearchResponse {
  items: RepositorySummary[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
  source: "all" | "tracked" | string;
  offline_mode: boolean;
  rate_limit_remaining: number | null;
  message: string | null;
}

export type DiscoveryProvider = "gitlab" | "bitbucket" | "codeberg" | "gitea";
export type PlatformProvider = "github" | DiscoveryProvider;

export interface DiscoveredRepository {
  provider: PlatformProvider;
  external_id: string;
  full_name: string;
  description: string | null;
  url: string;
  language: string | null;
  stars: number | null;
  forks: number | null;
  updated_at: string | null;
}

export interface DiscoveryResponse {
  items: DiscoveredRepository[];
  has_next: boolean;
  cached_at: string;
  stale: boolean;
}

export interface RepositoryReference {
  provider: PlatformProvider;
  full_name: string;
  url: string;
  explicit: boolean;
}

export interface DetectionResponse {
  detected: boolean;
  reference: RepositoryReference | null;
}

export interface ResolvedRepository {
  reference: RepositoryReference;
  repository: DiscoveredRepository;
  cached_at: string;
  stale: boolean;
}

export interface UnifiedSearchResponse {
  items: DiscoveredRepository[];
  total: number;
  page: number;
  page_size: number;
  has_next: boolean;
  cached_at: string;
  stale: boolean;
  detected: RepositoryReference | null;
  sources: Record<string, number>;
  errors: Record<string, string>;
  message: string | null;
}

export interface SyncResponse {
  synced_count: number;
  last_synced_at: string;
  rate_limit_remaining: number | null;
  rate_limit_reset: number | null;
  from_cache: boolean;
  message: string;
}

export interface TrendItem {
  name: string;
  category: string;
  repo_count: number;
  total_stars: number;
  avg_viral_score: number;
  top_languages: string[];
  sample_repos: string[];
  justification: string;
}

export interface DashboardStats {
  tracked_repos: number;
  new_repos_24h: number;
  analyzed_repos: number;
  collections_count: number;
  last_synced_at: string | null;
  top_languages: { language: string; count: number }[];
  top_projects_week: RepositorySummary[];
  emerging_trends: TrendItem[];
  star_progression: { name: string; stars: number; forks: number }[];
  star_timeline: { date: string; total_stars: number }[];
}

export interface IntelligenceReport {
  repo: RepositorySummary;
  analyzed_at: string;
  languages: Record<string, number>;
  main_files: string[];
  dependencies: string[];
  recent_commits_count: number | null;
  open_prs_count: number | null;
  readme_excerpt: string;
  signals: Record<string, boolean>;
  warnings: string[];
  sections: Record<string, string>;
  used_ollama: boolean;
}

export interface SavedAnalysisSummary {
  repo_id: number;
  full_name: string;
  language: string | null;
  stars: number;
  analyzed_at: string;
  used_ollama: boolean;
}

export interface IdeaProposal {
  name: string;
  description: string;
  problem_solved: string;
  target_audience: string;
  features: string[];
  differentiation: string;
  technologies: string[];
  architecture: string;
  difficulty: string;
  mvp: string;
  roadmap: string[];
  source_repos: string[];
  used_ollama: boolean;
}

export interface CollectionItemView {
  repo: RepositorySummary;
  notes: string;
  added_at: string;
}

export interface CollectionView {
  id: number;
  name: string;
  description: string;
  created_at: string;
  items: CollectionItemView[];
}

export interface SyncLogEntry {
  id: number;
  query: string;
  repos_count: number;
  status: string;
  error_message: string | null;
  synced_at: string;
}

export interface SnapshotPurgeResponse {
  deleted_snapshots: number;
  remaining_snapshots: number;
  db_size_bytes: number;
}

export interface SettingsStatus {
  app_name: string;
  version: string;
  github_token_configured: boolean;
  ollama_url: string;
  ollama_model: string;
  cache_ttl_seconds: number;
  last_synced_at: string | null;
  tracked_repos_count: number;
  saved_analyses_count: number;
  snapshots_count: number;
  db_size_bytes: number;
  recent_sync_logs: SyncLogEntry[];
  current_plan?: string;
  enforce_plans?: boolean;
}

export interface OllamaCheckResult {
  reachable: boolean;
  url: string;
  models?: string[];
  error?: string;
}

export interface DigestGenerateRequest {
  title: string;
  edition_label?: string;
  output_language: "fr" | "en";
  period?: "day" | "week" | "month" | null;
  language?: string;
  category?: string;
  sort_by?: "viral" | "stars" | "forks" | "updated";
  top_n: number;
  collection_id?: number | null;
  intro_note?: string;
  sponsor_label?: string;
  sponsor_url?: string;
  cta_text?: string;
  cta_url?: string;
  include_trends?: boolean;
  use_ollama?: boolean;
  save?: boolean;
}

export interface DigestRepoEntry {
  full_name: string;
  html_url: string;
  language: string | null;
  description: string | null;
  stars: number;
  forks: number;
  viral_score: number;
  is_provisional: boolean;
  license_name: string | null;
  notes: string;
}

export interface DigestResponse {
  id: number | null;
  title: string;
  edition_label: string;
  output_language: "fr" | "en";
  generated_at: string;
  intro: string;
  used_ollama: boolean;
  repos: DigestRepoEntry[];
  trends: TrendItem[];
  markdown: string;
  html: string;
  x_thread: string[];
  linkedin_post: string;
  locked_formats: string[];
}

export interface SavedDigestSummary {
  id: number;
  title: string;
  edition_label: string;
  output_language: string;
  repo_count: number;
  created_at: string;
}

export interface PlanLimits {
  max_collections: number;
  max_saved_digests: number;
  max_digest_repos: number;
  max_sync_per_page: number;
}

export interface PlanDefinition {
  key: "free" | "pro" | string;
  name: string;
  price_eur_monthly: number;
  tagline: string;
  recommended: boolean;
  features: string[];
  feature_flags: Record<string, boolean>;
  limits: PlanLimits;
  checkout_url: string | null;
}

export interface SubscriptionState {
  plan: string;
  status: string;
  effective_plan: string;
  billing_provider: string;
  customer_email: string | null;
  current_period_start: string | null;
  current_period_end: string | null;
  trial_ends_at: string | null;
  cancel_at_period_end: boolean;
  updated_at: string;
}

export interface BillingUsage {
  collections_count: number;
  saved_digests_count: number;
  tracked_repos_count: number;
  saved_analyses_count: number;
}

export interface BillingEventEntry {
  id: number;
  provider: string;
  event_id: string;
  event_type: string;
  status: string;
  summary: string;
  received_at: string;
  processed_at?: string | null;
  attempts?: number;
  last_error?: string | null;
}

export interface BillingOverview {
  enforce_plans: boolean;
  billing_provider: string;
  stripe_webhook_configured: boolean;
  lemon_squeezy_webhook_configured: boolean;
  checkout_configured: boolean;
  billing_portal_url: string | null;
  subscription: SubscriptionState;
  effective_features: Record<string, boolean>;
  effective_limits: PlanLimits;
  usage: BillingUsage;
  plans: PlanDefinition[];
  recent_events: BillingEventEntry[];
}

export interface CheckoutResponse {
  checkout_url: string;
  provider: string;
}

export interface PortalResponse {
  portal_url: string;
}

export interface CompactDatabaseResponse {
  status: string;
  size_before_bytes: number;
  db_size_bytes: number;
}

export interface UserProfile {
  id: number;
  email: string;
  role: string;
  created_at: string;
}

export interface AuthTokenResponse {
  access_token: string;
  token_type: string;
  expires_at: string;
  user: UserProfile;
}

export interface HealthStatus {
  status: string;
  app: string;
  version: string;
}

export interface AuthStatus {
  auth_required: boolean;
  setup_required: boolean;
  authenticated: boolean;
  token_ttl_hours: number;
}
