from pathlib import Path
from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parent.parent
INSECURE_DEFAULT_AUTH_SECRET = "dev-only-change-me-in-production"


class Settings(BaseSettings):
    app_name: str = "REPORADAR"
    app_version: str = "0.1.2"
    database_path: str = str(BACKEND_DIR / "reporadar.db")
    github_token: str | None = None
    github_api_base: str = "https://api.github.com"
    ollama_url: str = "http://localhost:11434"
    ollama_model: str = "llama3.2"
    cache_ttl_seconds: int = 900
    cors_origins: list[str] = ["http://localhost:5173", "http://127.0.0.1:5173"]

    # SaaS / Open-Core monetization settings (all optional; local-first stays unlocked by default)
    enforce_plans: bool = False
    billing_provider: str = "none"  # none | stripe | lemon_squeezy
    stripe_webhook_secret: str | None = None
    stripe_price_pro: str | None = None
    stripe_price_team: str | None = None
    lemon_squeezy_webhook_secret: str | None = None
    lemon_squeezy_variant_pro: str | None = None
    lemon_squeezy_variant_team: str | None = None
    checkout_url_pro: str | None = None
    checkout_url_team: str | None = None
    billing_portal_url: str | None = None

    # Multi-user auth (optional in local-first mode; set AUTH_REQUIRED=true for SaaS)
    auth_required: bool = False
    auth_secret: str = ""
    auth_token_ttl_hours: int = 72
    webhook_max_body_bytes: int = 1_048_576

    # Background auto-sync scheduler (keeps Viral Score snapshots updated 24/7 in cloud)
    auto_sync_enabled: bool = False
    auto_sync_interval_minutes: int = 360
    auto_sync_period: str = "week"
    auto_sync_min_stars: int = 100
    auto_sync_per_page: int = 20

    # Optional external DB URL placeholder (for future Supabase / Neon Postgres wiring)
    database_url: str | None = None

    @field_validator(
        "github_token",
        "stripe_webhook_secret",
        "stripe_price_pro",
        "stripe_price_team",
        "lemon_squeezy_webhook_secret",
        "lemon_squeezy_variant_pro",
        "lemon_squeezy_variant_team",
        "checkout_url_pro",
        "checkout_url_team",
        "billing_portal_url",
        mode="before",
    )
    @classmethod
    def sanitize_optional_str(cls, value: object) -> str | None:
        if value is None:
            return None
        cleaned = str(value).strip()
        return cleaned or None

    @field_validator("billing_provider", mode="before")
    @classmethod
    def normalize_billing_provider(cls, value: object) -> str:
        cleaned = str(value or "none").strip().lower()
        return cleaned if cleaned in ("none", "stripe", "lemon_squeezy") else "none"

    @field_validator("ollama_url", "github_api_base", mode="before")
    @classmethod
    def strip_trailing_slash(cls, value: object) -> str:
        return str(value).strip().rstrip("/")

    @field_validator("cors_origins", mode="after")
    @classmethod
    def sanitize_cors_origins(cls, origins: list[str]) -> list[str]:
        cleaned: list[str] = []
        for origin in origins:
            norm = str(origin).strip().rstrip("/")
            if norm and norm != "*":
                cleaned.append(norm)
        return cleaned

    @field_validator("auth_token_ttl_hours", mode="after")
    @classmethod
    def bound_token_ttl(cls, value: int) -> int:
        return max(1, min(int(value), 720))

    @field_validator("webhook_max_body_bytes", mode="after")
    @classmethod
    def bound_webhook_size(cls, value: int) -> int:
        return max(1024, min(int(value), 10_485_760))

    model_config = SettingsConfigDict(
        env_file=str(BACKEND_DIR / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )


settings = Settings()
