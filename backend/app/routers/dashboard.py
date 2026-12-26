from collections import Counter
from datetime import datetime, timedelta, timezone
from fastapi import APIRouter, Depends
from app.db import get_db
from app.schemas import DashboardStats, UserProfile
from app.services.auth import get_current_user
from app.services.repo_store import get_last_sync_time, get_star_timeline, query_repositories
from app.services.trend_detector import detect_trends

router = APIRouter(prefix="/api/dashboard", tags=["Dashboard"])


@router.get("", response_model=DashboardStats)
def get_dashboard(user: UserProfile = Depends(get_current_user)) -> DashboardStats:
    cutoff_24h = (datetime.now(timezone.utc) - timedelta(days=1)).isoformat()
    with get_db() as conn:
        tracked = int(conn.execute("SELECT COUNT(*) FROM repositories").fetchone()[0])
        new_24h = int(
            conn.execute(
                """
                SELECT COUNT(*) FROM (
                    SELECT repo_id, MIN(recorded_at) AS first_seen
                    FROM repo_snapshots
                    GROUP BY repo_id
                    HAVING first_seen >= ?
                )
                """,
                (cutoff_24h,),
            ).fetchone()[0]
        )
        analyzed = int(conn.execute("SELECT COUNT(*) FROM repo_analyses").fetchone()[0])
        collections = int(
            conn.execute(
                "SELECT COUNT(*) FROM collections WHERE workspace_id = ?",
                (user.workspace_id,),
            ).fetchone()[0]
        )

    all_repos, _ = query_repositories(page=1, page_size=500, sort_by="stars")
    lang_counts = Counter(r.language for r in all_repos if r.language)
    top_languages = [{"language": k, "count": v} for k, v in lang_counts.most_common(6)]

    top_projects, _ = query_repositories(period="week", sort_by="viral", page_size=6)

    trends = detect_trends(all_repos)[:6]

    star_progression = [
        {"name": r.name[:16], "stars": r.stars, "forks": r.forks}
        for r in all_repos[:8]
    ]

    return DashboardStats(
        tracked_repos=tracked,
        new_repos_24h=new_24h,
        analyzed_repos=analyzed,
        collections_count=collections,
        last_synced_at=get_last_sync_time(),
        top_languages=top_languages,
        top_projects_week=top_projects,
        emerging_trends=trends,
        star_progression=star_progression,
        star_timeline=get_star_timeline(limit_days=14),
    )
