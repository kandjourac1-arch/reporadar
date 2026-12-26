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
        "/api/trends",
        "/api/ideas/generate",
        "/api/collections",
        "/api/collections/{collection_id}/export/markdown",
        "/api/collections/{collection_id}/export/json",
        "/api/collections/{collection_id}/export/csv",
        "/api/auth/me",
        "/api/settings/status",
        "/api/settings/backup",
        "/api/settings/maintenance/purge-snapshots",
    ):
        assert required in paths, f"Missing OpenAPI route: {required}"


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
