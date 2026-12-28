import json
import sqlite3
from collections import defaultdict
from datetime import datetime, timedelta, timezone

from app.db import get_db, get_db_path
from app.schemas import RepositorySummary, SyncLogEntry
from app.services.search_query import parse_search_query, relevance_score
from app.services.security import escape_like_pattern, sanitize_http_url
from app.services.trend_detector import repo_fields_match_category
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


def _prepare_repository(raw: dict, now: str) -> tuple:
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
    return (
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
        stars,
        forks,
        open_issues,
        watchers,
    )


def _parse_timestamp(value: object) -> datetime | None:
    try:
        parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def _is_older_than_stored(conn: sqlite3.Connection, repo_id: int, synced_at: str) -> bool:
    row = conn.execute(
        "SELECT last_synced_at FROM repositories WHERE id = ?", (repo_id,)
    ).fetchone()
    stored = _parse_timestamp(row["last_synced_at"]) if row else None
    incoming = _parse_timestamp(synced_at)
    return bool(stored and incoming and incoming < stored)


def _upsert_one(conn: sqlite3.Connection, raw: dict, now: str) -> int:
    if _is_older_than_stored(conn, raw["id"], now):
        # Replayed cache page: never overwrite newer metrics or record a false snapshot.
        return int(raw["id"])
    values = _prepare_repository(raw, now)
    stars, forks, open_issues, watchers = values[-4:]
    # `full_name` is unique, but GitHub can hand a name to another repository (deleted and
    # recreated, or renamed). Keep the former holder, its snapshots and notes under a marked
    # name ("~" is not valid on GitHub) so the whole batch does not fail.
    conn.execute(
        """
        UPDATE repositories SET full_name = full_name || '~stale-' || id
        WHERE full_name = ? AND id != ?
        """,
        (values[1], raw["id"]),
    )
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
        values[:18],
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
            prev_dt = _parse_timestamp(latest["recorded_at"])
            curr_dt = _parse_timestamp(now)
            if prev_dt and curr_dt and abs((curr_dt - prev_dt).total_seconds()) < 60:
                should_insert = False

    if should_insert:
        conn.execute(
            """
            INSERT INTO repo_snapshots (repo_id, stars, forks, open_issues, watchers, recorded_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (raw["id"], stars, forks, open_issues, watchers, now),
        )
    return int(raw["id"])


def upsert_repository(raw: dict, synced_at: str | None = None) -> int:
    now = synced_at or utc_now_iso()
    with get_db() as conn:
        return _upsert_one(conn, raw, now)


def upsert_many_repositories(items: list[dict], synced_at: str | None = None) -> list[int]:
    """Upsert a batch of repositories and their snapshots in one transaction."""
    if not items:
        return []
    now = synced_at or utc_now_iso()
    ids: list[int] = []
    with get_db() as conn:
        conn.execute("BEGIN IMMEDIATE")
        for raw in items:
            if not isinstance(raw, dict) or not raw.get("id") or not raw.get("full_name"):
                continue
            ids.append(_upsert_one(conn, raw, now))
    return ids


def _empty_stats() -> dict:
    return {"snapshots": [], "snapshot_count": 0}


def _batch_snapshot_stats(conn, repo_ids: list[int]) -> dict[int, dict]:
    """Fetch only newest + oldest snapshots and total count for each repository.

    The Viral Score depends on the first/last snapshot and the number of samples,
    not on the full intermediate history. This keeps reads bounded regardless of
    how many snapshots a hot repository has accumulated.
    """
    if not repo_ids:
        return {}
    unique_ids = list(dict.fromkeys(repo_ids))
    result: dict[int, dict] = {}
    chunk_size = 400
    for i in range(0, len(unique_ids), chunk_size):
        chunk = unique_ids[i : i + chunk_size]
        placeholders = ",".join("?" for _ in chunk)
        # Index-assisted plan: the grouped subquery walks the covering
        # (repo_id, recorded_at DESC, id DESC) index for the count, and each scalar
        # subquery is a single LIMIT 1 index seek for the newest/oldest snapshot.
        rows = conn.execute(
            f"""
            SELECT c.repo_id AS repo_id,
                   c.total_count AS total_count,
                   (SELECT s.stars FROM repo_snapshots s
                    WHERE s.repo_id = c.repo_id ORDER BY s.recorded_at DESC, s.id DESC LIMIT 1) AS newest_stars,
                   (SELECT s.forks FROM repo_snapshots s
                    WHERE s.repo_id = c.repo_id ORDER BY s.recorded_at DESC, s.id DESC LIMIT 1) AS newest_forks,
                   (SELECT s.open_issues FROM repo_snapshots s
                    WHERE s.repo_id = c.repo_id ORDER BY s.recorded_at DESC, s.id DESC LIMIT 1) AS newest_open_issues,
                   (SELECT s.watchers FROM repo_snapshots s
                    WHERE s.repo_id = c.repo_id ORDER BY s.recorded_at DESC, s.id DESC LIMIT 1) AS newest_watchers,
                   (SELECT s.recorded_at FROM repo_snapshots s
                    WHERE s.repo_id = c.repo_id ORDER BY s.recorded_at DESC, s.id DESC LIMIT 1) AS newest_recorded_at,
                   (SELECT s.stars FROM repo_snapshots s
                    WHERE s.repo_id = c.repo_id ORDER BY s.recorded_at ASC, s.id ASC LIMIT 1) AS oldest_stars,
                   (SELECT s.forks FROM repo_snapshots s
                    WHERE s.repo_id = c.repo_id ORDER BY s.recorded_at ASC, s.id ASC LIMIT 1) AS oldest_forks,
                   (SELECT s.open_issues FROM repo_snapshots s
                    WHERE s.repo_id = c.repo_id ORDER BY s.recorded_at ASC, s.id ASC LIMIT 1) AS oldest_open_issues,
                   (SELECT s.watchers FROM repo_snapshots s
                    WHERE s.repo_id = c.repo_id ORDER BY s.recorded_at ASC, s.id ASC LIMIT 1) AS oldest_watchers,
                   (SELECT s.recorded_at FROM repo_snapshots s
                    WHERE s.repo_id = c.repo_id ORDER BY s.recorded_at ASC, s.id ASC LIMIT 1) AS oldest_recorded_at
            FROM (
                SELECT repo_id, COUNT(*) AS total_count
                FROM repo_snapshots
                WHERE repo_id IN ({placeholders})
                GROUP BY repo_id
            ) c
            """,
            chunk,
        ).fetchall()
        for r in rows:
            rid = int(r["repo_id"])
            entry = result.setdefault(rid, _empty_stats())
            entry["snapshot_count"] = int(r["total_count"])
            newest = {
                "stars": r["newest_stars"],
                "forks": r["newest_forks"],
                "open_issues": r["newest_open_issues"],
                "watchers": r["newest_watchers"],
                "recorded_at": r["newest_recorded_at"],
            }
            oldest = {
                "stars": r["oldest_stars"],
                "forks": r["oldest_forks"],
                "open_issues": r["oldest_open_issues"],
                "watchers": r["oldest_watchers"],
                "recorded_at": r["oldest_recorded_at"],
            }
            # compute_viral_score reads snapshots[0] as the newest and snapshots[-1] as
            # the oldest, so only these two rows are needed for any history length.
            entry["snapshots"] = [newest] if entry["snapshot_count"] == 1 else [newest, oldest]
    return result


def _batch_snapshots(conn, repo_ids: list[int]) -> dict[int, list[dict]]:
    """Full snapshot history for explicit history consumers (kept for compatibility)."""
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


def _row_to_summary(row, snapshots: list[dict], snapshot_count: int | None = None) -> RepositorySummary:
    viral = compute_viral_score(
        stars=row["stars"],
        forks=row["forks"],
        open_issues=row["open_issues"],
        watchers=row["watchers"],
        created_at=row["created_at"],
        pushed_at=row["pushed_at"],
        snapshots=snapshots,
        snapshot_count=snapshot_count,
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


def _summaries_from_rows(conn, rows: list) -> list[RepositorySummary]:
    stats = _batch_snapshot_stats(conn, [r["id"] for r in rows])
    summaries: list[RepositorySummary] = []
    for row in rows:
        entry = stats.get(int(row["id"]), _empty_stats())
        summaries.append(
            _row_to_summary(row, entry.get("snapshots", []), int(entry.get("snapshot_count", 0)))
        )
    return summaries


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
        return _summaries_from_rows(conn, [row])[0]


def get_repository_by_id(repo_id: int) -> RepositorySummary | None:
    with get_db() as conn:
        row = conn.execute("SELECT * FROM repositories WHERE id = ?", (repo_id,)).fetchone()
        if not row:
            return None
        return _summaries_from_rows(conn, [row])[0]


def get_repositories_by_ids(repo_ids: list[int]) -> dict[int, RepositorySummary]:
    if not repo_ids:
        return {}
    unique_ids = list(dict.fromkeys(repo_ids))
    with get_db() as conn:
        placeholders = ",".join("?" for _ in unique_ids)
        rows = conn.execute(
            f"SELECT * FROM repositories WHERE id IN ({placeholders})", unique_ids
        ).fetchall()
        summaries = _summaries_from_rows(conn, rows)
    return {summary.id: summary for summary in summaries}


def _viral_for_row(conn, row, stats_cache: dict[int, dict]) -> float:
    rid = int(row["id"])
    entry = stats_cache.get(rid)
    if entry is None:
        entry = _batch_snapshot_stats(conn, [rid]).get(rid, _empty_stats())
        stats_cache[rid] = entry
    viral = compute_viral_score(
        stars=row["stars"],
        forks=row["forks"],
        open_issues=row["open_issues"],
        watchers=row["watchers"],
        created_at=row["created_at"],
        pushed_at=row["pushed_at"],
        snapshots=entry.get("snapshots", []),
        snapshot_count=int(entry.get("snapshot_count", 0)),
    )
    return float(viral.total_score)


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
    if parsed and parsed.max_stars is not None:
        clauses.append("stars <= ?")
        params.append(parsed.max_stars)
    if parsed and parsed.max_forks is not None:
        clauses.append("forks <= ?")
        params.append(parsed.max_forks)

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
    for topic in topics_filter:
        like_topic = f"%{escape_like_pattern(topic[:80])}%"
        clauses.append(
            "(LOWER(COALESCE(topics, '')) LIKE LOWER(?) ESCAPE '\\' "
            "OR LOWER(COALESCE(description, '')) LIKE LOWER(?) ESCAPE '\\')"
        )
        params.extend([like_topic, like_topic])
    if period in ("day", "week", "month"):
        days = {"day": 1, "week": 7, "month": 30}[period]
        # Trending sync uses GitHub's `created:>=YYYY-MM-DD` filter: compare whole days too,
        # or repositories synced for a period would be missing from that same period.
        cutoff = (datetime.now(timezone.utc) - timedelta(days=days)).strftime("%Y-%m-%d")
        clauses.append("(created_at IS NOT NULL AND created_at >= ?)")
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
    has_category = bool(category and category.strip())
    needs_ranked_scan = sort_by == "viral" or has_category or has_text_search
    offset = (page - 1) * page_size

    with get_db() as conn:
        if not needs_ranked_scan:
            total = int(
                conn.execute(
                    f"SELECT COUNT(*) FROM repositories WHERE {where_sql}", params
                ).fetchone()[0]
            )
            rows = conn.execute(
                f"SELECT * FROM repositories WHERE {where_sql} ORDER BY {order_col} LIMIT ? OFFSET ?",
                [*params, page_size, offset],
            ).fetchall()
            return _summaries_from_rows(conn, rows), total

        # Rank/filter over lightweight rows first; hydrate snapshots only for the page
        # (or compute compact viral stats when sorting by Viral Score).
        rows = conn.execute(
            f"SELECT * FROM repositories WHERE {where_sql}", params
        ).fetchall()

        if has_category:
            rows = [
                row
                for row in rows
                if repo_fields_match_category(
                    row["name"],
                    row["description"],
                    row["language"],
                    _safe_topics(row["topics"]),
                    category or "",
                )
            ]

        stats_cache: dict[int, dict] = {}
        if sort_by == "viral" and rows:
            stats_cache = _batch_snapshot_stats(conn, [row["id"] for row in rows])
            for row in rows:
                stats_cache.setdefault(int(row["id"]), _empty_stats())

        def secondary_metric(row) -> float | str:
            if sort_by == "viral":
                return _viral_for_row(conn, row, stats_cache)
            if sort_by == "forks":
                return row["forks"]
            if sort_by == "updated":
                return row["pushed_at"] or row["updated_at"] or ""
            return row["stars"]

        if has_text_search:
            decorated = [
                (
                    relevance_score(
                        text_query,
                        row["full_name"],
                        row["description"],
                        _safe_topics(row["topics"]),
                        row["language"],
                        row["stars"],
                    ),
                    row,
                )
                for row in rows
            ]
            decorated.sort(
                key=lambda pair: (pair[0], secondary_metric(pair[1]), pair[1]["stars"]),
                reverse=True,
            )
            rows = [row for _, row in decorated]
        elif sort_by == "viral":
            rows = sorted(
                rows,
                key=lambda row: (secondary_metric(row), row["stars"]),
                reverse=True,
            )
        elif sort_by == "forks":
            rows = sorted(rows, key=lambda row: (row["forks"], row["stars"]), reverse=True)
        elif sort_by == "updated":
            rows = sorted(
                rows,
                key=lambda row: (row["pushed_at"] or row["updated_at"] or "", row["stars"]),
                reverse=True,
            )
        else:
            rows = sorted(rows, key=lambda row: (row["stars"], row["id"]), reverse=True)

        total = len(rows)
        page_rows = rows[offset : offset + page_size]
        return _summaries_from_rows(conn, page_rows), total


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
    cutoff = (datetime.now(timezone.utc) - timedelta(days=max(1, int(limit_days)))).isoformat()
    with get_db() as conn:
        # Carry-forward baseline: for each repo with recent snapshots, look up the last
        # snapshot before the cutoff through the (repo_id, recorded_at DESC, id DESC) index.
        baseline_rows = conn.execute(
            """
            SELECT r.repo_id AS repo_id,
                   (SELECT s.stars FROM repo_snapshots s
                    WHERE s.repo_id = r.repo_id AND s.recorded_at < ?
                    ORDER BY s.recorded_at DESC, s.id DESC LIMIT 1) AS baseline_stars
            FROM (SELECT DISTINCT repo_id FROM repo_snapshots WHERE recorded_at >= ?) r
            """,
            (cutoff, cutoff),
        ).fetchall()
        rows = conn.execute(
            """
            SELECT repo_id, stars, recorded_at
            FROM repo_snapshots
            WHERE recorded_at >= ?
            ORDER BY recorded_at ASC, id ASC
            """,
            (cutoff,),
        ).fetchall()

    # Carry the last observed value forward for repositories without a snapshot
    # on a given day. Otherwise partial syncs appear as a drop in total stars.
    by_day: dict[str, int] = {}
    latest: dict[int, int] = {}
    total = 0
    for base in baseline_rows:
        repo_id = int(base["repo_id"])
        stars = int(base["baseline_stars"] or 0)
        latest[repo_id] = stars
        total += stars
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


_SYNC_LOG_KEEP = 1000


def log_sync(query: str, repos_count: int, status: str, error_message: str | None = None) -> str:
    now = utc_now_iso()
    with get_db() as conn:
        conn.execute(
            "INSERT INTO sync_logs (query, repos_count, status, error_message, synced_at) VALUES (?, ?, ?, ?, ?)",
            (query, repos_count, status, error_message, now),
        )
        conn.execute(
            "DELETE FROM sync_logs WHERE id <= (SELECT MAX(id) FROM sync_logs) - ?",
            (_SYNC_LOG_KEEP,),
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
    VACUUM is intentionally NOT run here; use the explicit compact endpoint.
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
    return deleted, remaining


def compact_database() -> dict:
    """Reclaim space using a dedicated autocommit connection (outside any transaction)."""
    path = get_db_path()
    conn = sqlite3.connect(path, timeout=30.0, isolation_level=None)
    try:
        conn.execute("PRAGMA busy_timeout = 30000;")
        conn.execute("PRAGMA wal_checkpoint(TRUNCATE);")
        conn.execute("VACUUM;")
        conn.execute("PRAGMA optimize;")
        checkpoint = conn.execute("PRAGMA wal_checkpoint(TRUNCATE);").fetchone()
        quick = conn.execute("PRAGMA quick_check;").fetchone()
    finally:
        conn.close()
    return {
        "db_size_bytes": path.stat().st_size if path.exists() else 0,
        "quick_check": str(quick[0]) if quick else "unknown",
        "wal_checkpoint": list(checkpoint) if checkpoint else None,
    }
