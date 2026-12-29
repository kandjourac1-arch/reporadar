"""Digest generation and exports, plus what the removal of billing left behind."""

from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

from app.config import Settings, settings
from app.db import init_db
from app.main import app
from app.services.repo_store import upsert_repository
from app.services.security import reset_all_limiters


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "database_path", str(tmp_path / "test.db"))
    monkeypatch.setattr(settings, "auth_required", False)
    reset_all_limiters()
    init_db()
    yield TestClient(app)
    reset_all_limiters()


def _seed_repos() -> None:
    now = datetime.now(timezone.utc)
    pushed = (now - timedelta(hours=6)).isoformat()
    created = (now - timedelta(days=10)).isoformat()
    for repo_id, name, description, language, stars in (
        (501, "agent-studio", "Build <script>alert(1)</script> autonomous AI agents quickly", "Python", 2400),
        (502, "fast-sql", "Embedded SQLite toolkit in Rust", "Rust", 900),
    ):
        upsert_repository(
            {
                "id": repo_id,
                "full_name": f"acme/{name}",
                "name": name,
                "owner": {"login": "acme"},
                "description": description,
                "html_url": f"https://github.com/acme/{name}",
                "language": language,
                "topics": [],
                "stargazers_count": stars,
                "forks_count": stars // 10,
                "open_issues_count": 5,
                "watchers_count": stars,
                "license": {"spdx_id": "MIT"},
                "default_branch": "main",
                "created_at": created,
                "updated_at": pushed,
                "pushed_at": pushed,
            }
        )


def test_digest_generation_escaping_and_exports(client):
    _seed_repos()
    resp = client.post(
        "/api/digests/generate",
        json={
            "title": "Tech Pulse [x](https://phish.test)",
            "edition_label": "*Semaine 52*",
            "output_language": "fr",
            "top_n": 5,
            "sponsor_label": "Acme Cloud",
            "sponsor_url": "javascript:alert(1)",
            "cta_text": "S'abonner",
            "cta_url": "https://example.com/newsletter",
            "save": True,
        },
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["id"] is not None
    # Markdown escaping neutralizes link/emphasis injection from user-controlled fields.
    assert r"Tech Pulse \[x\]\(https://phish\.test\)" in data["markdown"]
    assert "[x](https://phish.test)" not in data["markdown"]
    assert r"\*Semaine 52\*" in data["markdown"]
    assert "\\<script\\>" in data["markdown"]
    assert "<script>alert(1)</script>" not in data["markdown"]
    assert "https://example.com/newsletter" in data["markdown"]
    assert "javascript:alert(1)" not in data["markdown"]
    assert "javascript:alert(1)" not in data["html"]
    assert "<script>alert(1)</script>" not in data["html"]
    assert "&lt;script&gt;alert(1)&lt;/script&gt;" in data["html"]
    assert len(data["x_thread"]) == 4  # hook + 2 repos + outro
    assert all(len(tweet) <= 280 for tweet in data["x_thread"])
    assert "acme/agent-studio" in data["linkedin_post"]

    digest_id = data["id"]
    assert len(client.get("/api/digests").json()) == 1
    assert client.get(f"/api/digests/{digest_id}").status_code == 200
    for fmt in ("markdown", "html", "txt", "json"):
        assert client.get(f"/api/digests/{digest_id}/export/{fmt}").status_code == 200, fmt
    assert client.get(f"/api/digests/{digest_id}/export/pdf").status_code == 400

    assert client.delete(f"/api/digests/{digest_id}").status_code == 200
    assert client.get(f"/api/digests/{digest_id}").status_code == 404


def test_no_plan_limits_remain(client):
    """The removed Free plan stopped at three collections and three digests, without CSV export."""
    _seed_repos()
    collections = [client.post("/api/collections", json={"name": f"C{i}"}) for i in range(5)]
    assert [r.status_code for r in collections] == [201] * 5
    assert client.get(f"/api/collections/{collections[0].json()['id']}/export/csv").status_code == 200
    for i in range(5):
        body = {"title": f"Weekly {i}", "save": True}
        assert client.post("/api/digests/generate", json=body).status_code == 200
    assert len(client.get("/api/digests").json()) == 5


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("GET", "/api/billing/plans"),
        ("POST", "/api/billing/checkout"),
        ("POST", "/api/billing/webhooks/stripe"),
        ("POST", "/api/billing/webhooks/lemon-squeezy"),
    ],
)
def test_billing_routes_are_gone(client, method, path):
    assert client.request(method, path).status_code == 404


def test_env_file_written_before_billing_was_removed_still_loads(tmp_path):
    env = tmp_path / ".env"
    env.write_text(
        "ENFORCE_PLANS=true\nBILLING_PROVIDER=stripe\nSTRIPE_SECRET_KEY=sk_test_old\n"
        "WEBHOOK_MAX_BODY_BYTES=not-a-number\nOLLAMA_MODEL=kept\n",
        encoding="utf-8",
    )
    loaded = Settings(_env_file=env)
    assert loaded.ollama_model == "kept"
    assert not hasattr(loaded, "enforce_plans")
