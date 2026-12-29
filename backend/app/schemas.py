from pydantic import BaseModel, Field, field_validator


class ViralScoreBreakdown(BaseModel):
    star_growth: float = Field(..., description="0-35 points")
    fork_progression: float = Field(..., description="0-20 points")
    dev_activity: float = Field(..., description="0-20 points")
    community_signals: float = Field(..., description="0-15 points")
    relative_growth: float = Field(..., description="0-10 points")


class ViralScoreResult(BaseModel):
    total_score: float
    is_provisional: bool
    snapshot_count: int
    breakdown: ViralScoreBreakdown
    explanations: dict[str, str]
    methodology_note: str = (
        "Measures observable momentum and activity signals only — not code quality or architectural soundness."
    )


class RepositorySummary(BaseModel):
    id: int
    full_name: str
    name: str
    owner: str
    description: str | None = None
    html_url: str
    language: str | None = None
    topics: list[str] = []
    stars: int
    forks: int
    open_issues: int
    watchers: int
    license_name: str | None = None
    default_branch: str = "main"
    created_at: str | None = None
    updated_at: str | None = None
    pushed_at: str | None = None
    last_synced_at: str
    viral_score: ViralScoreResult | None = None


class SnapshotPoint(BaseModel):
    stars: int
    forks: int
    open_issues: int
    watchers: int
    recorded_at: str


class TrendingResponse(BaseModel):
    items: list[RepositorySummary]
    total: int
    page: int
    page_size: int
    total_pages: int = 1
    last_synced_at: str | None = None
    offline_mode: bool = False
    available_languages: list[str] = []
    available_categories: list[str] = []


class RepositorySearchResponse(BaseModel):
    """Search results from the local index and, when enabled, GitHub."""

    items: list[RepositorySummary]
    total: int
    page: int
    page_size: int
    total_pages: int = 1
    source: str = "all"
    offline_mode: bool = False
    rate_limit_remaining: int | None = None
    message: str | None = None


class SyncRequest(BaseModel):
    period: str = Field(default="week", pattern="^(day|week|month)$")
    language: str | None = Field(default=None, max_length=60)
    category: str | None = Field(default=None, max_length=80)
    min_stars: int = Field(default=100, ge=0, le=1_000_000)
    per_page: int = Field(default=20, ge=1, le=50)
    force: bool = False


class SyncResponse(BaseModel):
    synced_count: int
    last_synced_at: str
    rate_limit_remaining: int | None = None
    rate_limit_reset: int | None = None
    from_cache: bool = False
    message: str


class IntelligenceReport(BaseModel):
    repo: RepositorySummary
    analyzed_at: str
    languages: dict[str, int]
    main_files: list[str]
    dependencies: list[str]
    recent_commits_count: int | None = None
    open_prs_count: int | None = None
    readme_excerpt: str = ""
    signals: dict[str, bool] = {}
    warnings: list[str] = []
    sections: dict[str, str]
    used_ollama: bool = False


class SavedAnalysisSummary(BaseModel):
    repo_id: int
    full_name: str
    language: str | None = None
    stars: int = 0
    analyzed_at: str
    used_ollama: bool = False


class TrendItem(BaseModel):
    name: str
    category: str
    repo_count: int
    total_stars: int
    avg_viral_score: float
    top_languages: list[str]
    sample_repos: list[str]
    justification: str


class IdeaProposal(BaseModel):
    name: str
    description: str
    problem_solved: str
    target_audience: str
    features: list[str]
    differentiation: str
    technologies: list[str]
    architecture: str
    difficulty: str
    mvp: str
    roadmap: list[str]
    source_repos: list[str]
    used_ollama: bool = False


class IdeaGenerateRequest(BaseModel):
    repo_full_names: list[str] = Field(..., min_length=1, max_length=10)
    use_ollama: bool = False


class CollectionCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=80)
    description: str = Field(default="", max_length=400)

    @field_validator("name")
    @classmethod
    def validate_non_empty_name(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Collection name cannot be empty.")
        return cleaned

    @field_validator("description")
    @classmethod
    def strip_description(cls, value: str) -> str:
        return value.strip()


class CollectionItemAdd(BaseModel):
    repo_id: int = Field(..., ge=1)
    notes: str = Field(default="", max_length=2000)


class CollectionItemView(BaseModel):
    repo: RepositorySummary
    notes: str
    added_at: str


class CollectionView(BaseModel):
    id: int
    name: str
    description: str
    created_at: str
    items: list[CollectionItemView] = []


class SyncLogEntry(BaseModel):
    id: int
    query: str
    repos_count: int
    status: str
    error_message: str | None = None
    synced_at: str


class SnapshotPurgeRequest(BaseModel):
    keep_days: int = Field(default=90, ge=1, le=3650)
    keep_latest_per_repo: int = Field(default=5, ge=1, le=100)
    confirm: bool = False


class SnapshotPurgeResponse(BaseModel):
    deleted_snapshots: int
    remaining_snapshots: int
    db_size_bytes: int


class SettingsStatus(BaseModel):
    app_name: str
    version: str
    github_token_configured: bool
    ollama_url: str
    ollama_model: str
    cache_ttl_seconds: int
    last_synced_at: str | None = None
    tracked_repos_count: int = 0
    saved_analyses_count: int = 0
    snapshots_count: int = 0
    db_size_bytes: int = 0
    recent_sync_logs: list[SyncLogEntry] = []
    current_plan: str = "free"
    enforce_plans: bool = False


class DashboardStats(BaseModel):
    tracked_repos: int
    new_repos_24h: int
    analyzed_repos: int
    collections_count: int
    last_synced_at: str | None = None
    top_languages: list[dict[str, int | str]]
    top_projects_week: list[RepositorySummary]
    emerging_trends: list[TrendItem]
    star_progression: list[dict[str, int | str]]
    star_timeline: list[dict[str, int | str]] = []


# ---------------------------------------------------------------------------
# Newsletter / Digest Generator
# ---------------------------------------------------------------------------


class DigestGenerateRequest(BaseModel):
    title: str = Field(default="REPORADAR Weekly Digest", min_length=1, max_length=120)
    edition_label: str = Field(default="", max_length=60)
    output_language: str = Field(default="fr", pattern="^(fr|en)$")
    period: str | None = Field(default="week", pattern="^(day|week|month)$")
    language: str | None = Field(default=None, max_length=60)
    category: str | None = Field(default=None, max_length=80)
    sort_by: str = Field(default="viral", pattern="^(viral|stars|forks|updated)$")
    top_n: int = Field(default=5, ge=1, le=20)
    collection_id: int | None = Field(default=None, ge=1)
    repo_full_names: list[str] = Field(default_factory=list, max_length=20)
    intro_note: str = Field(default="", max_length=1000)
    sponsor_label: str = Field(default="", max_length=140)
    sponsor_url: str = Field(default="", max_length=300)
    cta_text: str = Field(default="", max_length=180)
    cta_url: str = Field(default="", max_length=300)
    include_trends: bool = True
    use_ollama: bool = False
    save: bool = False


class DigestRepoEntry(BaseModel):
    full_name: str
    html_url: str
    language: str | None = None
    description: str | None = None
    stars: int
    forks: int
    viral_score: float
    is_provisional: bool
    license_name: str | None = None
    notes: str = ""


class DigestResponse(BaseModel):
    id: int | None = None
    title: str
    edition_label: str
    output_language: str
    generated_at: str
    intro: str
    used_ollama: bool = False
    repos: list[DigestRepoEntry] = []
    trends: list[TrendItem] = []
    markdown: str
    html: str
    x_thread: list[str]
    linkedin_post: str
    locked_formats: list[str] = []


class SavedDigestSummary(BaseModel):
    id: int
    title: str
    edition_label: str
    output_language: str
    repo_count: int
    created_at: str


# ---------------------------------------------------------------------------
# Local Plans, Feature Flags & Billing Webhooks
# ---------------------------------------------------------------------------


class PlanLimits(BaseModel):
    max_collections: int
    max_saved_digests: int
    max_digest_repos: int
    max_sync_per_page: int


class PlanDefinition(BaseModel):
    key: str
    name: str
    price_eur_monthly: int
    tagline: str
    recommended: bool = False
    features: list[str]
    feature_flags: dict[str, bool]
    limits: PlanLimits
    checkout_url: str | None = None


class SubscriptionState(BaseModel):
    plan: str = "free"
    status: str = "free"
    effective_plan: str = "free"
    billing_provider: str = "none"
    customer_email: str | None = None
    current_period_start: str | None = None
    current_period_end: str | None = None
    trial_ends_at: str | None = None
    cancel_at_period_end: bool = False
    updated_at: str


class BillingUsage(BaseModel):
    collections_count: int = 0
    saved_digests_count: int = 0
    tracked_repos_count: int = 0
    saved_analyses_count: int = 0


class BillingEventEntry(BaseModel):
    id: int
    provider: str
    event_id: str
    event_type: str
    status: str
    summary: str
    received_at: str
    processed_at: str | None = None
    attempts: int = 1
    last_error: str | None = None


class BillingOverview(BaseModel):
    enforce_plans: bool
    billing_provider: str
    stripe_webhook_configured: bool
    lemon_squeezy_webhook_configured: bool
    checkout_configured: bool
    billing_portal_url: str | None = None
    subscription: SubscriptionState
    effective_features: dict[str, bool]
    effective_limits: PlanLimits
    usage: BillingUsage
    plans: list[PlanDefinition]
    recent_events: list[BillingEventEntry] = []


class CheckoutRequest(BaseModel):
    plan: str = Field(default="pro", pattern="^pro$")


# ---------------------------------------------------------------------------
# Local single-user authentication
# ---------------------------------------------------------------------------


class AuthSetupRequest(BaseModel):
    email: str = Field(..., min_length=5, max_length=160)
    password: str = Field(..., min_length=10, max_length=256)

    @field_validator("password")
    @classmethod
    def validate_password_not_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Password cannot be blank.")
        return value


class AuthLoginRequest(BaseModel):
    email: str = Field(..., min_length=5, max_length=160)
    password: str = Field(..., min_length=1, max_length=256)


class ChangePasswordRequest(BaseModel):
    current_password: str = Field(..., min_length=1, max_length=256)
    new_password: str = Field(..., min_length=10, max_length=256)


class UserProfile(BaseModel):
    id: int
    email: str
    role: str
    created_at: str


class AuthTokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_at: str
    user: UserProfile
