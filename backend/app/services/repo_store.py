import json
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from app.db import get_db
from app.schemas import RepositorySummary, SyncLogEntry
from app.services.search_query import parse_search_query, relevance_score
from app.services.security import escape_like_pattern, sanitize_http_url
from app.services.trend_detector import repo_matches_category
from app.services.viral_score import compute_viral_score


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _safe_topics(raw_topics: str | None) -> list[str]:
    if not raw_topics:
        return []
    try:
        parsed = json.loads(raw_topics)
        return [str(t) for t in parsed] if isinstance(parsed, list) else []
    except (ValueError, TypeError):
        return []


def upsert_repository(raw: dict, synced_at: str | None = None) -> int:
    now = synced_at or utc_now_iso()
    full_name = str(raw["full_name"])
    owner_obj = raw.get("owner") or {}
    owner = (owner_obj.get("login") if isinstance(owner_obj, dict) else None) or full_name.split("/")[0]
    license_info = raw.get("license") or {}
    license_name = (
        (license_info.get("spdx_id") or license_info.get("name"))
        if isinstance(license_info, dict)
        else None
    )
    if license_name == "NOASSERTION":
        license_name = None
    topics_json = json.dumps(raw.get("topics") or [])
    safe_html_url = sanitize_http_url(raw.get("html_url")) or ""
    stars = max(0, int(raw.get("stargazers_count", 0) or 0))
    forks = max(0, int(raw.get("forks_count", 0) or 0))
    open_issues = max(0, int(raw.get("open_issues_count", 0) or 0))
    watchers = max(0, int(raw.get("watchers_count", 0) or 0))

    with get_db() as conn:
        conn.execute(
            """
            INSERT INTO repositories (
                id, full_name, name, owner, description, html_url, language, topics,
                stars, forks, open_issues, watchers, license_name, default_branch,
                created_at, updated_at, pushed_at, last_synced_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
                full_name=excluded.full_name,
                name=excluded.name,
                owner=excluded.owner,
                description=excluded.description,
                html_url=excluded.html_url,
                language=excluded.language,
                topics=excluded.topics,
                stars=excluded.stars,
                forks=excluded.forks,
                open_issues=excluded.open_issues,
                watchers=excluded.watchers,
                license_name=excluded.license_name,
                default_branch=excluded.default_branch,
                created_at=COALESCE(excluded.created_at, repositories.created_at),
                updated_at=excluded.updated_at,
                pushed_at=excluded.pushed_at,
                last_synced_at=excluded.last_synced_at
            """,
            (
                raw["id"],
                full_name,
                raw["name"],
                owner,
                raw.get("description"),
                safe_html_url,
                raw.get("language"),
                topics_json,
                stars,
                forks,
                open_issues,
                watchers,
                license_name,
                raw.get("default_branch") or "main",
                raw.get("created_at"),
                raw.get("updated_at"),
                raw.get("pushed_at"),
                now,
            ),
        )

        # Avoid duplicate identical snapshots within 60 seconds (e.g. accidental double-click sync)
        latest = conn.execute(
            """
            SELECT stars, forks, open_issues, watchers, recorded_at
            FROM repo_snapshots
            WHERE repo_id = ?
            ORDER BY recorded_at DESC, id DESC
            LIMIT 1
            """,
            (raw["id"],),
        ).fetchone()

        should_insert = True
        if latest:
            same_metrics = (
                latest["stars"] == stars
                and latest["forks"] == forks
                and latest["open_issues"] == open_issues
                and latest["watchers"] == watchers
            )
            if same_metrics:
                try:
                    prev_dt = datetime.fromisoformat(str(latest["recorded_at"]).replace("Z", "+00:00"))
                    curr_dt = datetime.fromisoformat(now.replace("Z", "+00:00"))
                    if abs((curr_dt - prev_dt).total_seconds()) < 60:
                        should_insert = False
                except ValueError:
                    should_insert = True

        if should_insert:
            conn.execute(
                """
                INSERT INTO repo_snapshots (repo_id, stars, forks, open_issues, watchers, recorded_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (raw["id"], stars, forks, open_issues, watchers, now),
            )
    return int(raw["id"])


def _batch_snapshots(conn, repo_ids: list[int]) -> dict[int, list[dict]]:
    if not repo_ids:
        return {}
    grouped: dict[int, list[dict]] = defaultdict(list)
    chunk_size = 400
    for i in range(0, len(repo_ids), chunk_size):
        chunk = repo_ids[i : i + chunk_size]
        placeholders = ",".join("?" for _ in chunk)
        rows = conn.execute(
            f"""
            SELECT repo_id, stars, forks, open_issues, watchers, recorded_at
            FROM repo_snapshots
            WHERE repo_id IN ({placeholders})
            ORDER BY recorded_at DESC, id DESC
            """,
            chunk,
        ).fetchall()
        for r in rows:
            grouped[r["repo_id"]].append(
                {
                    "stars": r["stars"],
                    "forks": r["forks"],
                    "open_issues": r["open_issues"],
                    "watchers": r["watchers"],
                    "recorded_at": r["recorded_at"],
                }
            )
    return grouped


def _row_to_summary(row, snapshots: list[dict]) -> RepositorySummary:
    viral = compute_viral_score(
        stars=row["stars"],
        forks=row["forks"],
        open_issues=row["open_issues"],
        watchers=row["watchers"],
        created_at=row["created_at"],
        pushed_at=row["pushed_at"],
        snapshots=snapshots,
    )
    return RepositorySummary(
        id=row["id"],
        full_name=row["full_name"],
        name=row["name"],
        owner=row["owner"],
        description=row["description"],
        html_url=row["html_url"],
        language=row["language"],
        topics=_safe_topics(row["topics"]),
        stars=row["stars"],
        forks=row["forks"],
        open_issues=row["open_issues"],
        watchers=row["watchers"],
        license_name=row["license_name"],
        default_branch=row["default_branch"],
        created_at=row["created_at"],
        updated_at=row["updated_at"],
        pushed_at=row["pushed_at"],
        last_synced_at=row["last_synced_at"],
        viral_score=viral,
    )


def get_snapshots_for_repo(repo_id: int) -> list[dict]:
    with get_db() as conn:
        rows = conn.execute(
            """
            SELECT stars, forks, open_issues, watchers, recorded_at
            FROM repo_snapshots
            WHERE repo_id = ?
            ORDER BY recorded_at DESC, id DESC
            """,
            (repo_id,),
        ).fetchall()
        return [dict(r) for r in rows]


def get_repository_by_full_name(full_name: str) -> RepositorySummary | None:
    with get_db() as conn:
        row = conn.execute(
            "SELECT * FROM repositories WHERE LOWER(full_name) = LOWER(?)", (full_name.strip(),)
        ).fetchone()
        if not row:
            return None
        snaps = _batch_snapshots(conn, [row["id"]]).get(row["id"], [])
        return _row_to_summary(row, snaps)


def get_repository_by_id(repo_id: int) -> RepositorySummary | None:
    with get_db() as conn:
        row = conn.execute("SELECT * FROM repositories WHERE id = ?", (repo_id,)).fetchone()
        if not row:
            return None
        snaps = _batch_snapshots(conn, [row["id"]]).get(row["id"], [])
        return _row_to_summary(row, snaps)


def get_repositories_by_ids(repo_ids: list[int]) -> dict[int, RepositorySummary]:
    if not repo_ids:
        return {}
    unique_ids = list(dict.fromkeys(repo_ids))
    with get_db() as conn:
        placeholders = ",".join("?" for _ in unique_ids)
        rows = conn.execute(
            f"SELECT * FROM repositories WHERE id IN ({placeholders})", unique_ids
        ).fetchall()
        snaps_map = _batch_snapshots(conn, [r["id"] for r in rows])
        return {r["id"]: _row_to_summary(r, snaps_map.get(r["id"], [])) for r in rows}


def _repo_matches_topic(repo: RepositorySummary, topic: str) -> bool:
    needle = topic.casefold()
    if any(needle in str(t).casefold() for t in repo.topics):
        return True
    return needle in (repo.description or "").casefold()


def query_repositories(
    search: str | None = None,
    language: str | None = None,
    category: str | None = None,
    period: str | None = None,
    min_stars: int = 0,
    min_forks: int = 0,
    sort_by: str = "stars",
    page: int = 1,
    page_size: int = 20,
) -> tuple[list[RepositorySummary], int]:
    parsed = parse_search_query(search) if search and search.strip() else None
    text_terms = list(parsed.terms) if parsed else []
    text_query = " ".join(text_terms)

    effective_language = language.strip() if language and language.strip() else None
    effective_min_stars = max(0, min_stars)
    effective_min_forks = max(0, min_forks)
    topics_filter: list[str] = []
    owner_filter: str | None = None
    if parsed:
        if parsed.language:
            effective_language = parsed.language
        if parsed.min_stars is not None:
            effective_min_stars = max(effective_min_stars, parsed.min_stars)
        if parsed.min_forks is not None:
            effective_min_forks = max(effective_min_forks, parsed.min_forks)
        topics_filter = list(parsed.topics)
        owner_filter = parsed.owner

    clauses = ["stars >= ?", "forks >= ?"]
    params: list = [effective_min_stars, effective_min_forks]

    if effective_language:
        clauses.append("LOWER(language) = LOWER(?)")
        params.append(effective_language)
    if owner_filter:
        clauses.append("LOWER(owner) = LOWER(?)")
        params.append(owner_filter)
    for term in text_terms:
        # Every free-text token must match at least one searchable field.
        like = f"%{escape_like_pattern(term[:120])}%"
        clauses.append(
            "(LOWER(full_name) LIKE LOWER(?) ESCAPE '\\' "
            "OR LOWER(COALESCE(description, '')) LIKE LOWER(?) ESCAPE '\\' "
            "OR LOWER(COALESCE(topics, '')) LIKE LOWER(?) ESCAPE '\\' "
            "OR LOWER(COALESCE(language, '')) LIKE LOWER(?) ESCAPE '\\' "
            "OR LOWER(owner) LIKE LOWER(?) ESCAPE '\\')"
        )
        params.extend([like, like, like, like, like])
    if period in ("day", "week", "month"):
        days = {"day": 1, "week": 7, "month": 30}[period]
        cutoff = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()
        clauses.append("(COALESCE(pushed_at, updated_at, last_synced_at) >= ?)")
        params.append(cutoff)

    where_sql = " AND ".join(clauses)
    order_col = (
        "forks DESC, id DESC"
        if sort_by == "forks"
        else "COALESCE(pushed_at, updated_at, '') DESC, id DESC"
        if sort_by == "updated"
        else "stars DESC, id DESC"
    )

    has_text_search = bool(text_terms)
    needs_python_sort_or_filter = (
        sort_by == "viral"
        or bool(category and category.strip())
        or has_text_search
        or bool(topics_filter)
    )

    with get_db() as conn:
        if not needs_python_sort_or_filter:
            total = conn.execute(
                f"SELECT COUNT(*) FROM repositories WHERE {where_sql}", params
            ).fetchone()[0]
            offset = (page - 1) * page_size
            rows = conn.execute(
                f"SELECT * FROM repositories WHERE {where_sql} ORDER BY {order_col} LIMIT ? OFFSET ?",
                [*params, page_size, offset],
            ).fetchall()
            snaps_map = _batch_snapshots(conn, [r["id"] for r in rows])
            items = [_row_to_summary(r, snaps_map.get(r["id"], [])) for r in rows]
            return items, int(total)

        # Accurate global sort/filter for text relevance, viral score, topics or trend category
        rows = conn.execute(
            f"SELECT * FROM repositories WHERE {where_sql} ORDER BY stars DESC, id DESC", params
        ).fetchall()
        snaps_map = _batch_snapshots(conn, [r["id"] for r in rows])
        all_items = [_row_to_summary(r, snaps_map.get(r["id"], [])) for r in rows]

    if category and category.strip():
        all_items = [r for r in all_items if repo_matches_category(r, category)]

    if topics_filter:
        all_items = [
            repo
            for repo in all_items
            if all(_repo_matches_topic(repo, topic) for topic in topics_filter)
        ]

    def secondary_metric(repo: RepositorySummary) -> float | str:
        if sort_by == "viral":
            return repo.viral_score.total_score if repo.viral_score else 0.0
        if sort_by == "forks":
            return repo.forks
        if sort_by == "updated":
            return repo.pushed_at or repo.updated_at or ""
        return repo.stars

    if has_text_search:
        # Relevance dominates, then the requested sort acts as a tie-breaker.
        decorated = [
            (
                relevance_score(
                    text_query,
                    repo.full_name,
                    repo.description,
                    repo.topics,
                    repo.language,
                    repo.stars,
                ),
                repo,
            )
            for repo in all_items
        ]
        decorated.sort(key=lambda pair: (pair[0], secondary_metric(pair[1])), reverse=True)
        all_items = [repo for _, repo in decorated]
    elif sort_by == "viral":
        all_items.sort(key=lambda x: (secondary_metric(x), x.stars), reverse=True)
    elif sort_by == "forks":
        all_items.sort(key=lambda x: (x.forks, x.stars), reverse=True)
    elif sort_by == "updated":
        all_items.sort(
            key=lambda x: (x.pushed_at or x.updated_at or "", x.stars), reverse=True
        )

    total = len(all_items)
    offset = (page - 1) * page_size
    return all_items[offset : offset + page_size], total


def get_available_languages() -> list[str]:
    with get_db() as conn:
        rows = conn.execute(
            """
            SELECT language, COUNT(*) AS cnt
            FROM repositories
            WHERE language IS NOT NULL AND TRIM(language) != ''
            GROUP BY language
            ORDER BY cnt DESC, language ASC
            LIMIT 40
            """
        ).fetchall()
        return [r["language"] for r in rows]


def get_star_timeline(limit_days: int = 14) -> list[dict[str, int | str]]:
    with get_db() as conn:
        rows = conn.execute(
            """
            SELECT repo_id, stars, recorded_at
            FROM repo_snapshots
            ORDER BY recorded_at ASC, id ASC
            """
        ).fetchall()
    # Carry the last observed value forward for repositories without a snapshot
    # on a given day. Otherwise partial syncs appear as a drop in total stars.
    by_day: dict[str, int] = {}
    latest: dict[int, int] = {}
    total = 0
    for r in rows:
        day = str(r["recorded_at"])[:10]
        repo_id = int(r["repo_id"])
        stars = int(r["stars"] or 0)
        total += stars - latest.get(repo_id, 0)
        latest[repo_id] = stars
        by_day[day] = total
    days = sorted(by_day.keys())[-max(1, limit_days):]
    return [{"date": d, "total_stars": by_day[d]} for d in days]


def get_last_sync_time() -> str | None:
    with get_db() as conn:
        row = conn.execute(
            "SELECT synced_at FROM sync_logs WHERE status = 'ok' ORDER BY id DESC LIMIT 1"
        ).fetchone()
        return row["synced_at"] if row else None


def get_recent_cached_sync(query_desc: str, ttl_seconds: int) -> dict | None:
    if ttl_seconds <= 0:
        return None
    with get_db() as conn:
        row = conn.execute(
            """
            SELECT repos_count, synced_at FROM sync_logs
            WHERE query = ? AND status = 'ok'
            ORDER BY id DESC LIMIT 1
            """,
            (query_desc,),
        ).fetchone()
    if not row:
        return None
    try:
        synced_dt = datetime.fromisoformat(str(row["synced_at"]).replace("Z", "+00:00"))
        if synced_dt.tzinfo is None:
            synced_dt = synced_dt.replace(tzinfo=timezone.utc)
        age = (datetime.now(timezone.utc) - synced_dt).total_seconds()
        if 0 <= age < ttl_seconds:
            return {"repos_count": row["repos_count"], "synced_at": row["synced_at"]}
    except ValueError:
        return None
    return None


def log_sync(query: str, repos_count: int, status: str, error_message: str | None = None) -> str:
    now = utc_now_iso()
    with get_db() as conn:
        conn.execute(
            "INSERT INTO sync_logs (query, repos_count, status, error_message, synced_at) VALUES (?, ?, ?, ?, ?)",
            (query, repos_count, status, error_message, now),
        )
    return now


def list_sync_logs(limit: int = 10) -> list[SyncLogEntry]:
    with get_db() as conn:
        rows = conn.execute(
            "SELECT id, query, repos_count, status, error_message, synced_at FROM sync_logs ORDER BY id DESC LIMIT ?",
            (limit,),
        ).fetchall()
        return [SyncLogEntry(**dict(r)) for r in rows]


def purge_old_snapshots(keep_days: int = 90, keep_latest_per_repo: int = 5) -> tuple[int, int]:
    """
    Delete snapshots older than keep_days while always preserving the latest
    keep_latest_per_repo snapshots per repository. Returns (deleted, remaining).
    """
    cutoff = (datetime.now(timezone.utc) - timedelta(days=max(1, keep_days))).isoformat()
    with get_db() as conn:
        cur = conn.execute(
            """
            DELETE FROM repo_snapshots
            WHERE recorded_at < ?
              AND id NOT IN (
                  SELECT id FROM (
                      SELECT id,
                             ROW_NUMBER() OVER (
                                 PARTITION BY repo_id
                                 ORDER BY recorded_at DESC, id DESC
                             ) AS rn
                      FROM repo_snapshots
                  )
                  WHERE rn <= ?
              )
            """,
            (cutoff, max(1, keep_latest_per_repo)),
        )
        deleted = int(cur.rowcount or 0)
        remaining = int(conn.execute("SELECT COUNT(*) FROM repo_snapshots").fetchone()[0])

    if deleted > 0:
        # Reclaim disk space on SSD after deletion (must run outside a transaction)
        with get_db() as conn:
            conn.commit()
            conn.execute("VACUUM;")

    return deleted, remaining
