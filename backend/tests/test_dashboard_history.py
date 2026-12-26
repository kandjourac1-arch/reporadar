from datetime import datetime, timedelta, timezone

from app.config import settings
from app.db import init_db
from app.services.repo_store import get_star_timeline, upsert_repository


def test_timeline_carries_forward_partial_syncs(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "database_path", str(tmp_path / "history.db"))
    init_db()
    now = datetime.now(timezone.utc)

    def record(repo_id, stars, days_ago):
        upsert_repository(
            {"id": repo_id, "full_name": f"org/repo{repo_id}", "name": f"repo{repo_id}",
             "stargazers_count": stars},
            synced_at=(now - timedelta(days=days_ago)).isoformat(),
        )

    record(1, 100, 2)
    record(2, 50, 2)
    record(1, 110, 1)
    record(2, 45, 0)
    assert [point["total_stars"] for point in get_star_timeline()] == [150, 160, 155]
    assert [point["total_stars"] for point in get_star_timeline(2)] == [160, 155]
