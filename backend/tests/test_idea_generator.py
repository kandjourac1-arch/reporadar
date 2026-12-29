"""The offline generator used to return the same text whatever repositories were selected."""

import asyncio
import json
from datetime import datetime, timedelta, timezone

import httpx
import pytest

from app.config import settings
from app.db import get_db, init_db
from app.services.idea_generator import generate_ideas
from app.services.repo_store import get_repository_by_id, upsert_repository


@pytest.fixture(autouse=True)
def db(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "database_path", str(tmp_path / "test.db"))
    init_db()


def _repo(repo_id: int, full_name: str, *, language: str | None, topics=(), license_id="MIT", stars=100):
    owner, name = full_name.split("/", 1)
    pushed = (datetime.now(timezone.utc) - timedelta(days=1)).isoformat()
    upsert_repository(
        {
            "id": repo_id,
            "full_name": full_name,
            "name": name,
            "owner": {"login": owner},
            "description": f"Description of {name}",
            "html_url": f"https://github.com/{full_name}",
            "language": language,
            "topics": list(topics),
            "stargazers_count": stars,
            "forks_count": 10,
            "open_issues_count": 7,
            "license": {"spdx_id": license_id} if license_id else None,
            "created_at": pushed,
            "updated_at": pushed,
            "pushed_at": pushed,
        }
    )
    return get_repository_by_id(repo_id)


def _ideas(repos, **kwargs):
    return asyncio.run(generate_ideas(repos, **kwargs))


def test_briefs_depend_on_the_selected_repositories():
    web = _ideas(
        [
            _repo(1, "psf/requests", language="Python", topics=["http", "client"]),
            _repo(2, "pallets/flask", language="Python", topics=["wsgi", "web"]),
        ]
    )
    games = _ideas(
        [
            _repo(3, "godotengine/godot", language="C++", topics=["game-engine"]),
            _repo(4, "blender/blender", language="C", topics=["3d"], license_id=None),
        ]
    )

    assert [idea.name for idea in web] == ["requests + flask", "requests starter", "flask starter"]
    for web_idea, game_idea in zip(web, games):
        assert set(web_idea.features) != set(game_idea.features)
    assert "about http" in " ".join(web[0].features)
    assert "about game-engine" in " ".join(games[0].features)
    assert "single Python codebase" in web[0].architecture
    assert "local HTTP/JSON" in games[0].architecture
    assert any("requests is MIT, flask is MIT" in f for f in web[0].features)
    assert any("no recognised license was found for blender" in f for f in games[0].features)
    assert web[0].source_repos == ["psf/requests", "pallets/flask"]
    assert web[2].source_repos == ["pallets/flask"]
    assert all(not idea.used_ollama and idea.difficulty == "" for idea in web + games)
    assert "8 GB" not in json.dumps([idea.model_dump() for idea in web + games])


def test_saved_intelligence_report_feeds_the_brief():
    repo = _repo(1, "acme/api", language="Python")
    report = {
        "repo": repo.model_dump(),
        "analyzed_at": datetime.now(timezone.utc).isoformat(),
        "languages": {},
        "main_files": [],
        "dependencies": ["fastapi", "pydantic"],
        "readme_excerpt": "",
        "signals": {"has_docker": False},
        "warnings": [],
        "sections": {},
    }
    with get_db() as conn:
        conn.execute(
            "INSERT INTO repo_analyses (repo_id, report_json, analyzed_at) VALUES (1, ?, ?)",
            (json.dumps(report), report["analyzed_at"]),
        )

    (brief,) = _ideas([repo])

    assert brief.technologies == ["Python", "fastapi", "pydantic"]
    assert any(f.startswith("A container setup") for f in brief.features)


@pytest.mark.parametrize("count", [1, 2, 3, 5, 10])
def test_every_selected_repository_appears_and_names_are_unique(count):
    # Same repository name under different owners: full names keep the briefs apart.
    repos = [_repo(i, f"owner{i}/tool", language=None) for i in range(1, count + 1)]
    ideas = _ideas(repos)

    assert {name for idea in ideas for name in idea.source_repos} == {r.full_name for r in repos}
    assert len({idea.name for idea in ideas}) == len(ideas)


def _fake_ollama(monkeypatch, answer: str | None):
    async def post(self, url, **kwargs):
        status, body = (200, {"response": answer}) if answer else (500, {})
        return httpx.Response(status, json=body, request=httpx.Request("POST", url))

    monkeypatch.setattr(httpx.AsyncClient, "post", post)


def test_long_model_answer_is_not_cut(monkeypatch):
    answer = json.dumps([{"name": f"Idea {i}", "description": "x" * 3000} for i in range(2)])
    _fake_ollama(monkeypatch, answer)

    ideas = _ideas([_repo(1, "acme/api", language="Python")], use_ollama=True)

    assert [(idea.name, idea.used_ollama) for idea in ideas] == [("Idea 0", True), ("Idea 1", True)]


def test_templates_are_returned_and_marked_when_the_model_fails(monkeypatch):
    _fake_ollama(monkeypatch, None)

    ideas = _ideas([_repo(1, "acme/api", language="Python")], use_ollama=True)

    assert [idea.used_ollama for idea in ideas] == [False]
