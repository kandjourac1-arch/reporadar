"""Equivalence tests for the compact snapshot-stats optimization (P2-1)."""

from datetime import datetime, timedelta, timezone

from app.config import settings
from app.db import get_db, init_db
from app.services.repo_store import (
    _batch_snapshot_stats,
    _batch_snapshots,
    query_repositories,
    upsert_repository,
)
from app.services.viral_score import compute_viral_score


def _raw_repo(repo_id: int, full_name: str) -> dict:
    owner, name = full_name.split("/", 1)
    now = datetime.now(timezone.utc)
    pushed = (now - timedelta(hours=5)).isoformat()
    return {
        "id": repo_id,
        "full_name": full_name,
        "name": name,
        "owner": {"login": owner},
        "description": "Perf equivalence repo",
        "html_url": f"https://github.com/{full_name}",
        "language": "Python",
        "topics": ["perf"],
        "stargazers_count": 100,
        "forks_count": 10,
        "open_issues_count": 2,
        "watchers_count": 100,
        "license": {"spdx_id": "MIT"},
        "default_branch": "main",
        "created_at": (now - timedelta(days=90)).isoformat(),
        "updated_at": pushed,
        "pushed_at": pushed,
    }


def test_compact_snapshot_stats_match_full_history_scores(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "database_path", str(tmp_path / "perf.db"))
    monkeypatch.setattr(settings, "auth_required", False)
    monkeypatch.setattr(settings, "enforce_plans", False)
    init_db()

    now = datetime.now(timezone.utc)
    counts = [0, 1, 2, 3, 4, 9, 25, 60]
    repo_ids = []
    for idx, count in enumerate(counts, start=1):
        repo_id = 7000 + idx
        repo_ids.append(repo_id)
        upsert_repository(_raw_repo(repo_id, f"acme/perf-{idx}"))
        with get_db() as conn:
            conn.execute("DELETE FROM repo_snapshots WHERE repo_id = ?", (repo_id,))
            for s in range(count):
                ts = (now - timedelta(days=count - s, hours=idx)).isoformat()
                conn.execute(
                    "INSERT INTO repo_snapshots (repo_id, stars, forks, open_issues, watchers, recorded_at) "
                    "VALUES (?, ?, ?, ?, ?, ?)",
                    (repo_id, 100 + s * (3 + idx), 10 + s * 2, 2 + s, 100 + s * 5, ts),
                )

    with get_db() as conn:
        rows = conn.execute(
            f"SELECT * FROM repositories WHERE id IN ({','.join('?' for _ in repo_ids)})",
            repo_ids,
        ).fetchall()
        full = _batch_snapshots(conn, repo_ids)
        compact = _batch_snapshot_stats(conn, repo_ids)

    for row in rows:
        rid = int(row["id"])
        full_score = compute_viral_score(
            stars=row["stars"],
            forks=row["forks"],
            open_issues=row["open_issues"],
            watchers=row["watchers"],
            created_at=row["created_at"],
            pushed_at=row["pushed_at"],
            snapshots=full.get(rid, []),
            snapshot_count=len(full.get(rid, [])),
        )
        entry = compact.get(rid, {"snapshots": [], "snapshot_count": 0})
        compact_score = compute_viral_score(
            stars=row["stars"],
            forks=row["forks"],
            open_issues=row["open_issues"],
            watchers=row["watchers"],
            created_at=row["created_at"],
            pushed_at=row["pushed_at"],
            snapshots=entry["snapshots"],
            snapshot_count=entry["snapshot_count"],
        )
        assert entry["snapshot_count"] == len(full.get(rid, []))
        assert compact_score.total_score == full_score.total_score
        assert compact_score.is_provisional == full_score.is_provisional
        assert compact_score.snapshot_count == full_score.snapshot_count
        assert compact_score.breakdown == full_score.breakdown
        assert compact_score.explanations == full_score.explanations


def test_viral_sorted_query_matches_naive_scoring(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "database_path", str(tmp_path / "perf2.db"))
    monkeypatch.setattr(settings, "auth_required", False)
    monkeypatch.setattr(settings, "enforce_plans", False)
    init_db()

    now = datetime.now(timezone.utc)
    for idx, count in enumerate([1, 2, 5, 12, 30], start=1):
        repo_id = 8000 + idx
        upsert_repository(_raw_repo(repo_id, f"acme/rank-{idx}"))
        with get_db() as conn:
            conn.execute("DELETE FROM repo_snapshots WHERE repo_id = ?", (repo_id,))
            for s in range(count):
                ts = (now - timedelta(days=count - s)).isoformat()
                conn.execute(
                    "INSERT INTO repo_snapshots (repo_id, stars, forks, open_issues, watchers, recorded_at) "
                    "VALUES (?, ?, ?, ?, ?, ?)",
                    (repo_id, 100 + s * (idx * 4), 10 + s * idx, 2, 100 + s * 3, ts),
                )

    with get_db() as conn:
        rows = conn.execute("SELECT * FROM repositories ORDER BY id").fetchall()
        full = _batch_snapshots(conn, [int(r["id"]) for r in rows])
        expected = []
        for row in rows:
            score = compute_viral_score(
                stars=row["stars"],
                forks=row["forks"],
                open_issues=row["open_issues"],
                watchers=row["watchers"],
                created_at=row["created_at"],
                pushed_at=row["pushed_at"],
                snapshots=full.get(int(row["id"]), []),
                snapshot_count=len(full.get(int(row["id"]), [])),
            )
            expected.append((float(score.total_score), int(row["stars"]), int(row["id"])))
        expected.sort(reverse=True)
        expected_ids = [item[2] for item in expected]

    items, total = query_repositories(sort_by="viral", page=1, page_size=10)
    assert total == len(expected_ids)
    assert [item.id for item in items] == expected_ids
