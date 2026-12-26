import httpx
import pytest

from app.config import settings
from app.db import init_db
from app.services.discovery import DiscoveryError, discover, fetch_discovery


@pytest.mark.asyncio
@pytest.mark.parametrize(("provider", "payload", "headers", "expected_stars"), [
    ("gitlab", [{"id": 1, "path_with_namespace": "group/sub/project", "web_url": "https://gitlab.com/group/sub/project", "star_count": 8}], {"x-next-page": "2"}, 8),
    ("codeberg", {"data": [{"id": 2, "full_name": "a/b", "html_url": "https://codeberg.org/a/b", "stars_count": 4}]}, {"x-total-count": "2"}, 4),
    ("bitbucket", {"values": [{"uuid": "abc", "full_name": "a/b", "links": {"html": {"href": "https://bitbucket.org/a/b"}}}], "next": "next"}, {}, None),
])
async def test_provider_results(provider, payload, headers, expected_stars):
    def respond(request):
        assert request.method == "GET"
        return httpx.Response(200, json=payload, headers=headers)

    async with httpx.AsyncClient(transport=httpx.MockTransport(respond)) as client:
        items, has_next = await fetch_discovery(client, provider, "python", 1, 1, "example")
    assert len(items) == 1
    assert items[0].provider == provider
    assert items[0].stars == expected_stars
    assert has_next


@pytest.mark.asyncio
async def test_cache_and_unavailable_provider(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "database_path", str(tmp_path / "test.db"))
    init_db()
    calls = 0

    async def fetch(client, provider, query, page, size, workspace):
        nonlocal calls
        calls += 1
        return [], False

    monkeypatch.setattr("app.services.discovery.fetch_discovery", fetch)
    first = await discover("gitlab", "python", 1, 12)
    second = await discover("gitlab", "python", 1, 12)
    assert first == second
    assert calls == 1

    async def unavailable(*args):
        raise DiscoveryError("unavailable")

    monkeypatch.setattr("app.services.discovery.fetch_discovery", unavailable)
    with pytest.raises(DiscoveryError):
        await discover("codeberg", "python", 1, 12)


@pytest.mark.asyncio
async def test_provider_error():
    async with httpx.AsyncClient(transport=httpx.MockTransport(lambda _: httpx.Response(503))) as client:
        with pytest.raises(DiscoveryError):
            await fetch_discovery(client, "gitlab", "python", 1, 12)
