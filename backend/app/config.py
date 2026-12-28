import json
from pathlib import Path
from typing import Annotated
from urllib.parse import urlsplit

from pydantic import field_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parent.parent
INSECURE_DEFAULT_AUTH_SECRET = "dev-only-change-me-in-production"


def _split_list(value: object) -> list[str]:
    """Accept a JSON array or a plain comma-separated string from the environment."""
    if value is None:
        return []
    if isinstance(value, str):
        raw = value.strip()
        if raw.startswith("["):
            try:
                value = json.loads(raw)
            except ValueError as exc:
                raise ValueError("expected a JSON array or a comma-separated list") from exc
        else:
            value = raw.split(",")
    if isinstance(value, (list, tuple)):
        return [str(part).strip() for part in value if str(part).strip()]
    raise ValueError("expected a JSON array or a comma-separated list")


class Settings(BaseSettings):
    app_name: str = "REPORADAR"
    app_version: str = "0.1.2"
    database_path: str = str(BACKEND_DIR / "reporadar.db")
    github_token: str | None = None
    github_api_base: str = "https://api.github.com"
    ollama_url: str = "http://localhost:11434"
    ollama_model: str = "llama3.2"
    cache_ttl_seconds: int = 900
    # NoDecode: let the validators below accept "a,b" as well as '["a","b"]'.
    cors_origins: Annotated[list[str], NoDecode] = ["http://localhost:5173", "http://127.0.0.1:5173"]
    # Public URL of the frontend, used to build checkout return URLs.
    public_app_url: str = "http://localhost:5173"
    enable_docs: bool = True
    # Extra Host header values to accept, besides loopback and the hosts of CORS_ORIGINS /
    # PUBLIC_APP_URL. Rejecting unknown hosts protects a local instance from DNS rebinding.
    allowed_hosts: Annotated[list[str], NoDecode] = []

    # Local single-user licensing (Stripe or Lemon Squeezy; all optional).
    enforce_plans: bool = False
    billing_provider: str = "none"  # none | stripe | lemon_squeezy
    stripe_webhook_secret: str | None = None
    stripe_secret_key: str | None = None
    stripe_price_pro: str | None = None
    lemon_squeezy_webhook_secret: str | None = None
    lemon_squeezy_variant_pro: str | None = None
    lemon_squeezy_store_slug: str | None = None
    # Optional hosted checkout links used when no server-side provider API key is configured.
    checkout_url_pro: str | None = None
    billing_portal_url: str | None = None

    # Local authentication. Enabled by default; first run creates the single owner account.
    auth_required: bool = True
    auth_secret: str = ""
    auth_token_ttl_hours: int = 72
    cookie_secure: bool | None = None
    trusted_proxies: Annotated[list[str], NoDecode] = ["127.0.0.1", "::1"]
    max_failed_logins: int = 5
    login_lockout_minutes: int = 15
    webhook_max_body_bytes: int = 1_048_576

    # Background auto-sync scheduler (keeps Viral Score snapshots updated)
    auto_sync_enabled: bool = False
    auto_sync_interval_minutes: int = 360
    auto_sync_period: str = "week"
    auto_sync_min_stars: int = 100
    auto_sync_per_page: int = 20

    @field_validator(
        "github_token",
        "stripe_webhook_secret",
        "stripe_secret_key",
        "stripe_price_pro",
        "lemon_squeezy_webhook_secret",
        "lemon_squeezy_variant_pro",
        "lemon_squeezy_store_slug",
        "checkout_url_pro",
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

    @field_validator("database_path", mode="after")
    @classmethod
    def anchor_database_path(cls, value: str) -> str:
        # A relative path must not depend on the directory the process was started from:
        # otherwise the API and the backup scripts silently use two different databases.
        path = Path(value).expanduser()
        return str(path if path.is_absolute() else BACKEND_DIR / path)

    @field_validator("cors_origins", "trusted_proxies", "allowed_hosts", mode="before")
    @classmethod
    def parse_list_setting(cls, value: object) -> list[str]:
        return _split_list(value)

    @field_validator("allowed_hosts", mode="after")
    @classmethod
    def normalize_allowed_hosts(cls, hosts: list[str]) -> list[str]:
        return [host.lower() for host in hosts]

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

    @field_validator("max_failed_logins", mode="after")
    @classmethod
    def bound_failed_logins(cls, value: int) -> int:
        return max(3, min(int(value), 20))

    @field_validator("login_lockout_minutes", mode="after")
    @classmethod
    def bound_lockout_minutes(cls, value: int) -> int:
        return max(1, min(int(value), 240))

    @field_validator("webhook_max_body_bytes", mode="after")
    @classmethod
    def bound_webhook_size(cls, value: int) -> int:
        return max(1024, min(int(value), 10_485_760))

    @field_validator("auto_sync_per_page", mode="after")
    @classmethod
    def bound_auto_sync_page(cls, value: int) -> int:
        return max(1, min(int(value), 100))

    @field_validator("auto_sync_period", mode="before")
    @classmethod
    def normalize_auto_sync_period(cls, value: object) -> str:
        cleaned = str(value or "week").strip().lower()
        return cleaned if cleaned in ("day", "week", "month") else "week"

    def accepted_hosts(self) -> frozenset[str]:
        """Host names (without port) this instance answers to."""
        hosts = {"localhost", "127.0.0.1", "::1", *self.allowed_hosts}
        for url in (*self.cors_origins, self.public_app_url):
            try:
                hostname = urlsplit(url).hostname
            except ValueError:
                hostname = None
            if hostname:
                hosts.add(hostname.lower())
        return frozenset(hosts)

    model_config = SettingsConfigDict(
        env_file=str(BACKEND_DIR / ".env"),
        env_file_encoding="utf-8",
        # `KEY=` (as shipped in .env.example and forwarded by docker-compose) means "use the
        # default"; without this, an empty COOKIE_SECURE aborts startup.
        env_ignore_empty=True,
        extra="ignore",
    )


settings = Settings()
