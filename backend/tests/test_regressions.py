"""Regression tests: each one reproduces a defect that existed before its fix."""

import asyncio
import hashlib
import hmac
import json
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import AsyncMock, patch
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest
from fastapi.testclient import TestClient

from app.config import BACKEND_DIR, Settings, settings
from app.db import get_db, init_db
from app.main import app
from app.services import billing, digest_generator, scheduler
from app.services.discovery import (
    RepositoryReference,
    fetch_discovery,
    fetch_repository,
    github_search_cache_key,
    write_github_search_cache,
)
from app.services.github_client import GitHubAPIError, GitHubClient
from app.services.idea_generator import _text_list
from app.services.repo_store import (
    get_repository_by_id,
    get_snapshots_for_repo,
    query_repositories,
    upsert_many_repositories,
    upsert_repository,
)
from app.services.search_query import parse_search_query
from app.services.security import reset_all_limiters
from app.services.trend_detector import get_trend_categories, github_keywords_for_category


def _ago(**delta) -> str:
    return (datetime.now(timezone.utc) - timedelta(**delta)).isoformat()


def _raw(repo_id: int, full_name: str, stars: int = 1000, forks: int = 100, **extra) -> dict:
    owner, name = full_name.split("/", 1)
    return {
        "id": repo_id,
        "full_name": full_name,
        "name": name,
        "owner": {"login": owner},
        "description": "An agent framework",
        "html_url": f"https://github.com/{full_name}",
        "language": "Python",
        "topics": [],
        "stargazers_count": stars,
        "forks_count": forks,
        "open_issues_count": 5,
        "watchers_count": stars,
        "license": {"spdx_id": "MIT"},
        "default_branch": "main",
        "created_at": _ago(days=10),
        "updated_at": _ago(hours=2),
        "pushed_at": _ago(hours=2),
        **extra,
    }


@pytest.fixture
def db(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "database_path", str(tmp_path / "test.db"))
    monkeypatch.setattr(settings, "auth_required", False)
    monkeypatch.setattr(settings, "enforce_plans", False)
    reset_all_limiters()
    init_db()
    yield
    reset_all_limiters()


@pytest.fixture
def client(db):
    return TestClient(app)


# --- Configuration ---------------------------------------------------------


@pytest.mark.parametrize("example", [BACKEND_DIR / ".env.example", BACKEND_DIR.parent / ".env.example"])
def test_shipped_env_example_starts(example: Path):
    """`start-backend.bat` copies this file: `COOKIE_SECURE=` used to abort the first launch."""
    loaded = Settings(_env_file=example)
    assert loaded.cookie_secure is None
    assert loaded.public_app_url == "http://localhost:5173"
    assert Path(loaded.database_path) == BACKEND_DIR / "reporadar.db"


def test_list_settings_accept_commas_and_json(monkeypatch):
    monkeypatch.setenv("TRUSTED_PROXIES", "10.0.0.1, 10.0.0.2")
    monkeypatch.setenv("CORS_ORIGINS", '["http://a.test","http://b.test"]')
    monkeypatch.setenv("ALLOWED_HOSTS", "My-PC.local")
    loaded = Settings(_env_file=None)
    assert loaded.trusted_proxies == ["10.0.0.1", "10.0.0.2"]
    assert loaded.cors_origins == ["http://a.test", "http://b.test"]
    assert loaded.accepted_hosts() >= {"my-pc.local", "a.test", "b.test", "localhost"}


# --- Storage ---------------------------------------------------------------


def test_reused_repository_name_does_not_lose_the_batch(db):
    upsert_repository(_raw(1, "acme/tool"))
    ids = upsert_many_repositories([_raw(2, "acme/tool"), _raw(3, "acme/other")])
    assert ids == [2, 3]
    former = get_repository_by_id(1)
    assert former is not None and former.full_name == "acme/tool~stale-1"
    assert get_repository_by_id(2).full_name == "acme/tool"


def test_swapped_repository_names_both_end_up_right(db):
    upsert_many_repositories([_raw(1, "acme/a"), _raw(2, "acme/b")])
    upsert_many_repositories([_raw(1, "acme/b"), _raw(2, "acme/a")])
    assert get_repository_by_id(1).full_name == "acme/b"
    assert get_repository_by_id(2).full_name == "acme/a"


def test_cached_search_page_never_overwrites_newer_metrics(client):
    key = github_search_cache_key("tool", 1, 10, None, 0, 0, "auto")
    write_github_search_cache(key, [_raw(1, "acme/tool", stars=1000)], 1)
    with get_db() as conn:
        conn.execute("UPDATE discovery_cache SET cached_at = ?", (_ago(minutes=5),))
    upsert_repository(_raw(1, "acme/tool", stars=6000))

    response = client.get("/api/repositories/search", params={"q": "tool"})
    assert response.status_code == 200
    assert response.json()["items"][0]["stars"] == 6000
    assert [s["stars"] for s in get_snapshots_for_repo(1)] == [6000]


@pytest.mark.parametrize(
    ("query", "expected"),
    [
        ("stars:<100", {50}),
        ("stars:<=100", {50, 100}),
        ("stars:>100", {101, 500}),
        ("stars:>=100", {100, 101, 500}),
        ("stars:100..101", {100, 101}),
        ("stars:100", {100}),
    ],
)
def test_local_star_qualifiers_match_github_semantics(db, query, expected):
    upsert_many_repositories([_raw(n, f"acme/r{n}", stars=n) for n in (50, 100, 101, 500)])
    items, total = query_repositories(search=query)
    assert {repo.stars for repo in items} == expected
    assert total == len(expected)


def test_period_filter_keeps_repositories_created_on_the_first_day(db):
    # GitHub's `created:>=<date>` covers the whole day, so the local filter must as well.
    first_day = (datetime.now(timezone.utc) - timedelta(days=7)).strftime("%Y-%m-%dT00:00:01Z")
    upsert_repository(_raw(1, "acme/edge", created_at=first_day))
    assert query_repositories(period="week")[1] == 1


def test_resaving_without_a_note_keeps_the_note(client):
    upsert_repository(_raw(1, "acme/tool"))
    collection = client.post("/api/collections", json={"name": "Watch"}).json()["id"]
    url = f"/api/collections/{collection}/items"
    for note, expected in (("first", "first"), ("", "first"), ("second", "second")):
        assert client.post(url, json={"repo_id": 1, "notes": note}).status_code == 201
        assert client.get("/api/collections").json()[0]["items"][0]["notes"] == expected


# --- Viral Score -----------------------------------------------------------


def test_second_sync_minutes_later_does_not_sink_the_score(db):
    upsert_repository(_raw(1, "acme/rocket", stars=9000), synced_at=_ago(minutes=3))
    before = get_repository_by_id(1).viral_score
    upsert_repository(_raw(1, "acme/rocket", stars=9000))
    after = get_repository_by_id(1).viral_score
    assert after.snapshot_count == 2
    assert after.is_provisional is True
    assert after.total_score == pytest.approx(before.total_score, abs=0.5)


def test_steady_growth_scores_alike_before_and_after_measurement(db):
    # 100 stars/day since creation, then 100 stars measured over one more day.
    upsert_repository(_raw(1, "acme/steady", stars=1000, forks=100), synced_at=_ago(days=1, minutes=1))
    estimated = get_repository_by_id(1).viral_score
    upsert_repository(_raw(1, "acme/steady", stars=1100, forks=110))
    measured = get_repository_by_id(1).viral_score
    assert measured.is_provisional is False
    assert measured.breakdown.star_growth == pytest.approx(estimated.breakdown.star_growth, abs=1)
    assert measured.breakdown.fork_progression == pytest.approx(
        estimated.breakdown.fork_progression, abs=1
    )


# --- Browser-facing protections in open mode -------------------------------


def test_open_mode_rejects_cross_site_writes(client):
    evil = {"Origin": "https://evil.example"}
    assert client.post("/api/collections", json={"name": "x"}, headers=evil).status_code == 403
    assert client.post("/api/collections", json={"name": "x"}, headers={"Origin": "null"}).status_code == 403
    assert client.get("/api/collections").json() == []
    own = {"Origin": settings.cors_origins[0]}
    assert client.post("/api/collections", json={"name": "x"}, headers=own).status_code == 201
    assert client.post("/api/collections", json={"name": "script"}).status_code == 201


def test_unknown_host_is_rejected_but_local_names_and_ips_work(client):
    def status(host: str, path: str = "/api/settings/export") -> int:
        return client.get(path, headers={"Host": host}).status_code

    assert status("attacker.example") == 400
    assert status("localhost.attacker.example:8000") == 400
    for host in ("localhost:8000", "127.0.0.1:8000", "[::1]:8000", "192.168.1.20:8080"):
        assert status(host) == 200, host
    assert status("load-balancer", "/api/health") == 200


def test_webhooks_accept_any_host(client, monkeypatch):
    monkeypatch.setattr(settings, "stripe_webhook_secret", None)
    response = client.post(
        "/api/billing/webhooks/stripe", content=b"{}", headers={"Host": "hooks.example.com"}
    )
    assert response.status_code == 503  # reached the handler: only the secret is missing


# --- GitHub client ---------------------------------------------------------


def _renamed_repo_handler(request: httpx.Request) -> httpx.Response:
    if request.url.path == "/repos/joyent/node":
        return httpx.Response(
            301,
            headers={"location": "https://api.github.com/repositories/27193779"},
            json={"message": "Moved Permanently"},
        )
    return httpx.Response(200, json=_raw(27193779, "nodejs/node"))


@pytest.mark.asyncio
async def test_renamed_repository_is_followed():
    async with httpx.AsyncClient(transport=httpx.MockTransport(_renamed_repo_handler)) as http:
        assert (await GitHubClient(client=http).get_repo("joyent", "node"))["full_name"] == "nodejs/node"
        reference = RepositoryReference(
            provider="github", full_name="joyent/node", url="https://github.com/joyent/node"
        )
        assert (await fetch_repository(http, reference)).full_name == "nodejs/node"


@pytest.mark.asyncio
async def test_redirect_to_another_host_is_never_followed(monkeypatch):
    monkeypatch.setattr(settings, "github_token", "secret-token")
    hosts: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        hosts.append(request.url.host)
        return httpx.Response(301, headers={"location": "https://evil.example/steal"})

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
        with pytest.raises(GitHubAPIError) as error:
            await GitHubClient(client=http).get_repo("acme", "tool")
    assert error.value.status_code == 502
    assert set(hosts) == {"api.github.com"}


@pytest.mark.asyncio
async def test_rejected_github_token_is_not_relayed_as_our_401():
    transport = httpx.MockTransport(lambda _: httpx.Response(401, json={"message": "Bad credentials"}))
    async with httpx.AsyncClient(transport=transport) as http:
        with pytest.raises(GitHubAPIError) as error:
            await GitHubClient(client=http).get_repo("acme", "tool")
    assert error.value.status_code == 502
    assert "GITHUB_TOKEN" in str(error.value)


@pytest.mark.asyncio
async def test_category_sync_sends_keywords_within_github_limits():
    queries: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        queries.append(request.url.params["q"])
        return httpx.Response(200, json={"items": []})

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
        github = GitHubClient(client=http)
        for category in get_trend_categories():
            assert github_keywords_for_category(category), category
            await github.search_trending(category=category)
        await github.search_trending(category="quantum")
    assert all(1 <= query.count(" OR ") <= 5 for query in queries[:-1])
    assert queries[-1].endswith(" quantum")


@pytest.mark.asyncio
async def test_gitlab_language_filter_is_applied_by_the_server():
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.params["with_programming_language"] == "Go"
        project = {"id": 1, "path_with_namespace": "g/p", "web_url": "https://gitlab.com/g/p"}
        return httpx.Response(200, json=[project])

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
        items, _ = await fetch_discovery(http, "gitlab", "cli", 1, 5, None, language="Go")
    assert items[0].language == "Go"


def test_search_bounds_combine():
    parsed = parse_search_query("stars:>10 stars:<=50 forks:<5")
    assert (parsed.min_stars, parsed.max_stars) == (11, 50)
    assert (parsed.min_forks, parsed.max_forks) == (None, 4)


# --- Repository Intelligence ----------------------------------------------


def _github(**overrides):
    methods = {
        "get_repo": AsyncMock(return_value=_raw(1, "acme/tool", stars=1500)),
        "get_readme": AsyncMock(return_value="# Tool\nA useful tool."),
        "get_languages": AsyncMock(return_value={"Python": 10}),
        "get_contents": AsyncMock(return_value=[{"name": "tests"}, {"name": "requirements.txt"}]),
        "get_raw_file": AsyncMock(return_value="fastapi\n"),
        "get_recent_commits_count": AsyncMock(return_value=3),
        "get_open_prs_count": AsyncMock(return_value=1),
        **overrides,
    }
    return patch.multiple("app.services.github_client.GitHubClient", **methods)


def test_failed_refresh_keeps_the_saved_report(client):
    url = "/api/intelligence/acme/tool"
    with _github():
        assert client.get(url).json()["signals"]["has_tests"] is True

    limited = AsyncMock(side_effect=GitHubAPIError("rate limit exceeded", status_code=429))
    outages = [
        {"get_repo": limited},
        {"get_contents": limited},
        {"get_raw_file": limited},
    ]
    for outage in outages:
        with _github(**outage):
            shown = client.get(url, params={"refresh": True})
        assert shown.status_code == 200
        assert shown.json()["signals"]["has_tests"] is True
        assert "Refresh failed" in shown.json()["warnings"][0]

    saved = client.get(url).json()
    assert saved["dependencies"] == ["fastapi"]
    assert saved["warnings"] == []


def test_unread_structure_is_unknown_not_absent(client):
    down = AsyncMock(side_effect=GitHubAPIError("Network error", status_code=502))
    with _github(get_contents=down):
        report = client.get("/api/intelligence/acme/tool").json()
    assert "has_tests" not in report["signals"]
    assert report["signals"]["has_readme"] is True
    assert "Tests dir: unknown" in report["sections"]["3_architecture"]
    assert "Add automated tests" not in report["sections"]["8_improvement_opportunities"]
    assert report["sections"]["7_reproduction_difficulty"].startswith("Unknown")


def test_large_root_still_finds_tests_and_manifests(client):
    entries = [{"name": f"a{n:02}"} for n in range(60)] + [{"name": "requirements.txt"}, {"name": "tests"}]
    with _github(get_contents=AsyncMock(return_value=entries)):
        report = client.get("/api/intelligence/acme/tool").json()
    assert report["signals"]["has_tests"] is True
    assert report["dependencies"] == ["fastapi"]
    assert len(report["main_files"]) == 40


def test_analysis_without_any_data_is_an_error_not_an_empty_report(client):
    upsert_repository(_raw(1, "acme/tool"))
    limited = AsyncMock(side_effect=GitHubAPIError("rate limit exceeded", status_code=429))
    names = ("get_readme", "get_languages", "get_contents", "get_recent_commits_count", "get_open_prs_count")
    with _github(**{name: limited for name in names}):
        assert client.get("/api/intelligence/acme/tool").status_code == 429
    assert client.get("/api/intelligence").json() == []


def test_refresh_updates_repository_metrics(client):
    upsert_repository(_raw(1, "acme/tool", stars=1000), synced_at=_ago(hours=1))
    with _github():
        report = client.get("/api/intelligence/acme/tool", params={"refresh": True}).json()
    assert report["repo"]["stars"] == 1500


# --- Scheduler -------------------------------------------------------------


@pytest.mark.asyncio
async def test_auto_sync_survives_a_failed_round(monkeypatch):
    stop = asyncio.Event()
    rounds = 0

    async def flaky_round() -> int:
        nonlocal rounds
        rounds += 1
        if rounds == 1:
            raise RuntimeError("database is locked")
        stop.set()
        return 0

    async def no_wait(awaitable, timeout):
        awaitable.close()
        raise asyncio.TimeoutError

    monkeypatch.setattr(scheduler, "run_auto_sync_once", flaky_round)
    monkeypatch.setattr(scheduler.asyncio, "wait_for", no_wait)
    await scheduler.auto_sync_loop(stop)
    assert rounds == 2


# --- Billing ---------------------------------------------------------------


@pytest.fixture
def stripe(client, monkeypatch):
    monkeypatch.setattr(settings, "enforce_plans", True)
    monkeypatch.setattr(settings, "billing_provider", "stripe")
    monkeypatch.setattr(settings, "stripe_webhook_secret", "whsec_test")
    monkeypatch.setattr(settings, "stripe_price_pro", "price_pro")
    clock = iter(range(int(time.time()) - 1000, int(time.time())))

    def send(event_type: str, obj: dict) -> dict:
        created = next(clock)
        event = {"id": f"evt_{created}", "type": event_type, "created": created, "data": {"object": obj}}
        payload, stamp = json.dumps(event).encode(), str(int(time.time()))
        signature = hmac.new(b"whsec_test", f"{stamp}.".encode() + payload, hashlib.sha256).hexdigest()
        response = client.post(
            "/api/billing/webhooks/stripe",
            content=payload,
            headers={"Stripe-Signature": f"t={stamp},v1={signature}"},
        )
        assert response.status_code == 200
        return client.get("/api/billing/plans").json()["subscription"]

    return send


def _subscription(sub: str, price: str, status: str = "active", customer: str = "cus_1") -> dict:
    """Shape used since API 2025-03-31: the period sits on the item."""
    item = {"price": {"id": price}, "current_period_end": int(time.time()) + 86400}
    return {"id": sub, "customer": customer, "status": status, "items": {"data": [item]}}


def test_stripe_current_api_shape_and_foreign_events(stripe):
    state = stripe("customer.subscription.created", _subscription("sub_1", "price_pro"))
    assert state["effective_plan"] == "pro"
    assert state["current_period_end"] is not None

    # Same Stripe account, but another product, another subscription or another customer.
    stripe("customer.subscription.updated", _subscription("sub_2", "price_other"))
    stripe("customer.subscription.updated", _subscription("sub_3", "price_pro", status="canceled"))
    refund = {"customer": "cus_2", "amount": 100, "amount_refunded": 100, "refunded": True}
    assert stripe("charge.refunded", refund)["effective_plan"] == "pro"

    period_end = int(time.time()) + 86400 * 31
    invoice = {
        "customer": "cus_1",
        "parent": {"subscription_details": {"subscription": "sub_1"}},
        "lines": {
            "data": [
                {
                    "pricing": {"price_details": {"price": "price_pro"}},
                    "period": {"end": period_end},
                }
            ]
        },
    }
    assert stripe("invoice.payment_failed", invoice)["status"] == "past_due"
    paid = stripe("invoice.paid", invoice)
    assert paid["effective_plan"] == "pro"
    assert datetime.fromisoformat(paid["current_period_end"]).timestamp() == period_end

    assert stripe("charge.refunded", {**refund, "customer": "cus_1"})["status"] == "refunded"


@pytest.fixture
def lemon(client, monkeypatch):
    monkeypatch.setattr(settings, "enforce_plans", True)
    monkeypatch.setattr(settings, "billing_provider", "lemon_squeezy")
    monkeypatch.setattr(settings, "lemon_squeezy_webhook_secret", "ls_test")
    monkeypatch.setattr(settings, "lemon_squeezy_variant_pro", "42")
    minutes = iter(range(1000, 0, -1))

    def send(event_name: str, data_type: str, data_id: str, **attributes) -> dict:
        attributes = {"customer_id": 7, "updated_at": _ago(minutes=next(minutes)), **attributes}
        body = {
            # The same value for every event: it may identify the endpoint, not the delivery.
            "meta": {"event_name": event_name, "webhook_id": "endpoint-1"},
            "data": {"type": data_type, "id": data_id, "attributes": attributes},
        }
        payload = json.dumps(body).encode()
        signature = hmac.new(b"ls_test", payload, hashlib.sha256).hexdigest()
        response = client.post(
            "/api/billing/webhooks/lemon-squeezy", content=payload, headers={"X-Signature": signature}
        )
        assert response.status_code == 200
        return client.get("/api/billing/plans").json()["subscription"]

    return send


def test_lemon_squeezy_documented_shapes_and_foreign_events(lemon):
    renews = (datetime.now(timezone.utc) + timedelta(days=30)).isoformat()
    created = lemon(
        "subscription_created", "subscriptions", "9", variant_id=42, status="active", renews_at=renews
    )
    assert created["effective_plan"] == "pro"

    lemon("order_refunded", "orders", "1", first_order_item={"variant_id": 99}, status="refunded")
    lemon("subscription_expired", "subscriptions", "10", variant_id=99, status="expired")
    unchanged = lemon(
        "order_refunded", "orders", "2", first_order_item={"variant_id": 42}, status="partial_refund"
    )
    assert unchanged["effective_plan"] == "pro"

    # Invoices name their subscription in `subscription_id` and carry no variant.
    failed = lemon("subscription_payment_failed", "subscription-invoices", "5", subscription_id=9)
    assert failed["status"] == "past_due"
    recovered = lemon("subscription_payment_success", "subscription-invoices", "6", subscription_id=9)
    assert recovered["effective_plan"] == "pro"
    assert recovered["current_period_end"] is not None

    refunded = lemon(
        "order_refunded", "orders", "3", first_order_item={"variant_id": 42}, status="refunded"
    )
    assert refunded["effective_plan"] == "free"


def test_lemon_checkout_url_encodes_the_email(monkeypatch):
    monkeypatch.setattr(settings, "lemon_squeezy_store_slug", "acme")
    monkeypatch.setattr(settings, "lemon_squeezy_variant_pro", "42")
    url = billing._lemon_checkout_url("pro", "me+x&checkout[discount_code]=FREE@example.com")
    query = parse_qs(urlsplit(url).query)
    assert query["checkout[email]"] == ["me+x&checkout[discount_code]=FREE@example.com"]
    assert "checkout[discount_code]" not in query


def test_event_being_processed_asks_the_provider_to_retry(client):
    claim = dict(provider="stripe", event_id="evt_1", event_type="x", provider_event_at=_ago(), payload=b"")
    with get_db() as conn:
        conn.execute(
            """
            INSERT INTO billing_events (provider, event_id, event_type, status, received_at, attempts)
            VALUES ('stripe', 'evt_1', 'x', 'processing', ?, 1)
            """,
            (_ago(),),
        )
    with pytest.raises(billing.HTTPException) as error:
        billing._process_event(**claim, handler=lambda _: {})
    assert error.value.status_code == 409


# --- Digests and ideas -----------------------------------------------------


def test_long_posts_keep_their_link_intact():
    url = "https://github.com/" + "o" * 39 + "/" + "r" * 90
    post = digest_generator._tweet_with_link("word " * 80, url)
    assert len(post) <= 280
    assert post.endswith(url)


def test_english_html_digest_has_no_french_label(client):
    upsert_repository(_raw(1, "acme/agent"))
    body = {"title": "Weekly", "output_language": "en", "save": False}
    html = client.post("/api/digests/generate", json=body).json()["html"]
    assert "avg Viral" in html
    assert "moy." not in html


def test_analysis_saved_with_an_earlier_score_formula_stays_readable(client):
    """Renaming a score component must not make saved reports disappear."""
    upsert_repository(_raw(1, "acme/agent"))
    old_score = {
        "total_score": 99.0,
        "is_provisional": False,
        "snapshot_count": 5,
        "breakdown": {
            "star_growth": 35,
            "fork_progression": 20,
            "dev_activity": 20,
            "community_signals": 15,
            "consistency": 9,
        },
        "explanations": {"consistency": "Tracked consistently across 5 snapshots."},
    }
    saved = {
        "repo": {**get_repository_by_id(1).model_dump(), "viral_score": old_score},
        "analyzed_at": _ago(days=30),
        "languages": {},
        "main_files": [],
        "dependencies": [],
        "readme_excerpt": "",
        "signals": {},
        "warnings": [],
        "sections": {"1_presentation": "Saved earlier."},
        "used_ollama": False,
    }
    with get_db() as conn:
        conn.execute(
            "INSERT INTO repo_analyses (repo_id, report_json, analyzed_at) VALUES (1, ?, ?)",
            (json.dumps(saved), saved["analyzed_at"]),
        )

    report = client.get("/api/intelligence/acme/agent")

    assert report.status_code == 200
    assert report.json()["sections"]["1_presentation"] == "Saved earlier."
    score = report.json()["repo"]["viral_score"]
    assert score == get_repository_by_id(1).viral_score.model_dump()
    assert "relative_growth" in score["breakdown"]


def test_model_strings_become_lists_of_items_not_characters():
    assert _text_list("- Fast\n- Offline", 6) == ["Fast", "Offline"]
    assert _text_list(["a", "", 3], 6) == ["a", "3"]
    assert _text_list(None, 6) == []


def test_backup_file_can_be_given_as_documented(db, tmp_path):
    from scripts.backup_db import main as backup_main
    from scripts.restore_db import main as restore_main

    upsert_repository(_raw(1, "acme/tool"))
    assert backup_main(["--output", str(tmp_path / "backups")]) == 0
    backup = next((tmp_path / "backups").glob("*.db"))
    with get_db() as conn:
        conn.execute("DELETE FROM repositories")
    assert restore_main([str(backup), "--confirm"]) == 0
    assert get_repository_by_id(1) is not None
