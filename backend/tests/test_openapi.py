from fastapi.testclient import TestClient

from app.main import app


def test_openapi_schema_and_core_routes():
    client = TestClient(app)
    resp = client.get("/openapi.json")
    assert resp.status_code == 200
    spec = resp.json()
    assert spec["info"]["title"] == "REPORADAR"

    paths = spec["paths"]
    for required in (
        "/api/health",
        "/api/dashboard",
        "/api/trending",
        "/api/trending/sync",
        "/api/trending/{repo_id}/snapshots",
        "/api/intelligence",
        "/api/intelligence/{owner}/{name}",
        "/api/intelligence/{owner}/{name}/export/markdown",
        "/api/repositories/search",
        "/api/repositories/search-all",
        "/api/repositories/discover",
        "/api/repositories/resolve",
        "/api/trends",
        "/api/ideas/generate",
        "/api/collections",
        "/api/collections/{collection_id}/export/markdown",
        "/api/collections/{collection_id}/export/json",
        "/api/collections/{collection_id}/export/csv",
        "/api/digests",
        "/api/digests/generate",
        "/api/digests/{digest_id}/export/{fmt}",
        "/api/auth/status",
        "/api/auth/setup",
        "/api/auth/login",
        "/api/auth/logout",
        "/api/auth/change-password",
        "/api/auth/me",
        "/api/billing/plans",
        "/api/billing/events",
        "/api/billing/checkout",
        "/api/billing/portal",
        "/api/billing/webhooks/stripe",
        "/api/billing/webhooks/lemon-squeezy",
        "/api/settings/status",
        "/api/settings/export",
        "/api/settings/ollama-check",
        "/api/settings/maintenance/purge-snapshots",
        "/api/settings/maintenance/compact",
    ):
        assert required in paths, f"Missing OpenAPI route: {required}"

    # Retired SaaS-only endpoints must stay removed.
    for removed in (
        "/api/auth/register",
        "/api/billing/plan/simulate",
        "/api/settings/backup",
    ):
        assert removed not in paths, f"Unexpected legacy route still exposed: {removed}"


def test_settings_schema_never_exposes_secret_fields():
    spec = TestClient(app).get("/openapi.json").json()
    status_props = set(spec["components"]["schemas"]["SettingsStatus"]["properties"].keys())
    for forbidden in (
        "github_token",
        "auth_secret",
        "database_url",
        "stripe_webhook_secret",
        "lemon_squeezy_webhook_secret",
    ):
        assert forbidden not in status_props
    # Subscription/user schemas must not reintroduce the multi-tenant workspace concept.
    for schema_name in ("SubscriptionState", "UserProfile"):
        props = set(spec["components"]["schemas"][schema_name]["properties"].keys())
        assert "workspace_id" not in props
