import json
import os
import sqlite3
import time
from contextlib import closing, contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable, Generator

from app.config import settings

SCHEMA_VERSION = 4


def get_db_path() -> Path:
    path = Path(settings.database_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    return path


def _connect() -> sqlite3.Connection:
    conn = sqlite3.connect(get_db_path(), timeout=10.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA busy_timeout = 5000;")
    conn.execute("PRAGMA foreign_keys = ON;")
    conn.execute("PRAGMA synchronous = NORMAL;")
    return conn


def _restrict_db_permissions(path: Path) -> None:
    try:
        if path.exists():
            os.chmod(path, 0o600)
    except OSError:
        pass


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _table_exists(conn: sqlite3.Connection, table_name: str) -> bool:
    row = conn.execute(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", (table_name,)
    ).fetchone()
    return row is not None


def _table_columns(conn: sqlite3.Connection, table_name: str) -> set[str]:
    rows = conn.execute(f"PRAGMA table_info({table_name})").fetchall()
    return {str(r["name"]) for r in rows}


def _add_column_if_missing(conn: sqlite3.Connection, table: str, column: str, ddl: str) -> None:
    if column not in _table_columns(conn, table):
        conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {ddl}")


# ---------------------------------------------------------------------------
# Version 1 — baseline schema (fresh databases use the final single-user shape)
# `license_state` and `billing_events` belonged to a billing feature that was removed. Nothing reads
# them any more; the migrations stay as they were, so that existing databases upgrade unchanged.
# ---------------------------------------------------------------------------


def _create_baseline(conn: sqlite3.Connection) -> None:
    statements = [
        """
        CREATE TABLE IF NOT EXISTS repositories (
            id INTEGER PRIMARY KEY,
            full_name TEXT UNIQUE NOT NULL,
            name TEXT NOT NULL,
            owner TEXT NOT NULL,
            description TEXT,
            html_url TEXT NOT NULL,
            language TEXT,
            topics TEXT DEFAULT '[]',
            stars INTEGER DEFAULT 0,
            forks INTEGER DEFAULT 0,
            open_issues INTEGER DEFAULT 0,
            watchers INTEGER DEFAULT 0,
            license_name TEXT,
            default_branch TEXT DEFAULT 'main',
            created_at TEXT,
            updated_at TEXT,
            pushed_at TEXT,
            last_synced_at TEXT NOT NULL
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS discovery_cache (
            cache_key TEXT PRIMARY KEY,
            payload TEXT NOT NULL,
            cached_at TEXT NOT NULL
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS repo_snapshots (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            repo_id INTEGER NOT NULL,
            stars INTEGER NOT NULL,
            forks INTEGER NOT NULL,
            open_issues INTEGER NOT NULL,
            watchers INTEGER NOT NULL,
            recorded_at TEXT NOT NULL,
            FOREIGN KEY (repo_id) REFERENCES repositories(id) ON DELETE CASCADE
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS repo_analyses (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            repo_id INTEGER NOT NULL UNIQUE,
            report_json TEXT NOT NULL,
            analyzed_at TEXT NOT NULL,
            FOREIGN KEY (repo_id) REFERENCES repositories(id) ON DELETE CASCADE
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS collections (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL UNIQUE,
            description TEXT DEFAULT '',
            created_at TEXT NOT NULL
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS collection_items (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            collection_id INTEGER NOT NULL,
            repo_id INTEGER NOT NULL,
            notes TEXT DEFAULT '',
            added_at TEXT NOT NULL,
            UNIQUE(collection_id, repo_id),
            FOREIGN KEY (collection_id) REFERENCES collections(id) ON DELETE CASCADE,
            FOREIGN KEY (repo_id) REFERENCES repositories(id) ON DELETE CASCADE
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS sync_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            query TEXT NOT NULL,
            repos_count INTEGER NOT NULL,
            status TEXT NOT NULL,
            error_message TEXT,
            synced_at TEXT NOT NULL
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS digests (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            title TEXT NOT NULL,
            edition_label TEXT DEFAULT '',
            output_language TEXT NOT NULL DEFAULT 'fr',
            payload_json TEXT NOT NULL,
            created_at TEXT NOT NULL
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            email TEXT NOT NULL UNIQUE,
            password_hash TEXT NOT NULL,
            role TEXT NOT NULL DEFAULT 'owner',
            created_at TEXT NOT NULL,
            failed_login_attempts INTEGER NOT NULL DEFAULT 0,
            locked_until TEXT
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS sessions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            token_hash TEXT NOT NULL UNIQUE,
            user_id INTEGER NOT NULL,
            created_at TEXT NOT NULL,
            expires_at TEXT NOT NULL,
            revoked_at TEXT,
            last_used_at TEXT,
            ip_address TEXT,
            user_agent TEXT,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS app_meta (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS license_state (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            plan TEXT NOT NULL DEFAULT 'free',
            status TEXT NOT NULL DEFAULT 'free',
            billing_provider TEXT NOT NULL DEFAULT 'none',
            customer_email TEXT,
            external_customer_id TEXT,
            external_subscription_id TEXT,
            current_period_start TEXT,
            current_period_end TEXT,
            trial_ends_at TEXT,
            cancel_at_period_end INTEGER NOT NULL DEFAULT 0,
            last_event_at TEXT,
            last_event_id TEXT,
            updated_at TEXT NOT NULL
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS billing_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            provider TEXT NOT NULL,
            event_id TEXT NOT NULL UNIQUE,
            event_type TEXT NOT NULL,
            status TEXT NOT NULL,
            summary TEXT DEFAULT '',
            received_at TEXT NOT NULL,
            processed_at TEXT,
            provider_event_at TEXT,
            attempts INTEGER NOT NULL DEFAULT 1,
            last_error TEXT,
            payload_sha256 TEXT
        )
        """,
        "CREATE INDEX IF NOT EXISTS idx_repo_analyses_repo ON repo_analyses(repo_id)",
        "CREATE INDEX IF NOT EXISTS idx_collection_items_repo ON collection_items(repo_id)",
        "CREATE INDEX IF NOT EXISTS idx_users_email ON users(email)",
        "CREATE INDEX IF NOT EXISTS idx_sessions_token_hash ON sessions(token_hash)",
    ]
    for stmt in statements:
        conn.execute(stmt)


# ---------------------------------------------------------------------------
# Version 2 — consolidate multi-tenant workspace data into the single local user
# ---------------------------------------------------------------------------


def _rebuild_collections_single_user(conn: sqlite3.Connection) -> None:
    if "workspace_id" not in _table_columns(conn, "collections"):
        return
    rows = conn.execute(
        "SELECT id, name, description, created_at FROM collections ORDER BY id ASC"
    ).fetchall()
    conn.execute(
        """
        CREATE TABLE collections_single (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL UNIQUE,
            description TEXT DEFAULT '',
            created_at TEXT NOT NULL
        )
        """
    )
    used: set[str] = set()
    for row in rows:
        base = str(row["name"] or "Collection")
        name = base
        suffix = 2
        while name.casefold() in used:
            name = f"{base} ({suffix})"
            suffix += 1
        used.add(name.casefold())
        conn.execute(
            "INSERT INTO collections_single (id, name, description, created_at) VALUES (?, ?, ?, ?)",
            (row["id"], name, row["description"] or "", row["created_at"]),
        )
    conn.execute("DROP TABLE collections")
    conn.execute("ALTER TABLE collections_single RENAME TO collections")
    conn.execute("DROP INDEX IF EXISTS idx_collections_workspace")


def _rebuild_digests_single_user(conn: sqlite3.Connection) -> None:
    if "workspace_id" not in _table_columns(conn, "digests"):
        return
    conn.execute(
        """
        CREATE TABLE digests_single (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            title TEXT NOT NULL,
            edition_label TEXT DEFAULT '',
            output_language TEXT NOT NULL DEFAULT 'fr',
            payload_json TEXT NOT NULL,
            created_at TEXT NOT NULL
        )
        """
    )
    conn.execute(
        """
        INSERT INTO digests_single (id, title, edition_label, output_language, payload_json, created_at)
        SELECT id, title, edition_label, output_language, payload_json, created_at
        FROM digests
        """
    )
    conn.execute("DROP TABLE digests")
    conn.execute("ALTER TABLE digests_single RENAME TO digests")
    conn.execute("DROP INDEX IF EXISTS idx_digests_workspace")


def _rebuild_users_single_user(conn: sqlite3.Connection) -> None:
    cols = _table_columns(conn, "users")
    if "workspace_id" not in cols:
        _add_column_if_missing(conn, "users", "failed_login_attempts", "INTEGER NOT NULL DEFAULT 0")
        _add_column_if_missing(conn, "users", "locked_until", "TEXT")
        return
    conn.execute(
        """
        CREATE TABLE users_single (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            email TEXT NOT NULL UNIQUE,
            password_hash TEXT NOT NULL,
            role TEXT NOT NULL DEFAULT 'owner',
            created_at TEXT NOT NULL,
            failed_login_attempts INTEGER NOT NULL DEFAULT 0,
            locked_until TEXT
        )
        """
    )
    conn.execute(
        """
        INSERT INTO users_single (id, email, password_hash, role, created_at)
        SELECT id, email, password_hash, 'owner', created_at FROM users ORDER BY id ASC
        """
    )
    conn.execute("DROP TABLE users")
    conn.execute("ALTER TABLE users_single RENAME TO users")


def _migrate_billing_to_license_state(conn: sqlite3.Connection) -> None:
    if not _table_exists(conn, "workspace_billing"):
        return
    if not _table_exists(conn, "license_state"):
        _migrate_003_billing_tables(conn)
    row = conn.execute(
        """
        SELECT * FROM workspace_billing
        ORDER BY
            CASE WHEN LOWER(status) IN ('active', 'trialing', 'trial') AND LOWER(plan) IN ('pro', 'team') THEN 0 ELSE 1 END,
            CASE WHEN LOWER(plan) = 'team' THEN 0 WHEN LOWER(plan) = 'pro' THEN 1 ELSE 2 END,
            updated_at DESC
        LIMIT 1
        """
    ).fetchone()
    if row:
        plan = "pro" if str(row["plan"]).lower() in ("pro", "team") else "free"
        raw_status = str(row["status"]).lower()
        status_map = {"trialing": "trial", "trial": "trial", "active": "active"}
        status = status_map.get(raw_status, "free" if plan == "free" else raw_status)
        if status not in ("free", "trial", "active", "past_due", "canceled", "expired", "refunded"):
            status = "free"
        if plan == "free":
            status = "free"
        conn.execute(
            """
            INSERT INTO license_state (
                id, plan, status, billing_provider, customer_email, external_customer_id,
                external_subscription_id, current_period_end, cancel_at_period_end, updated_at
            ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO NOTHING
            """,
            (
                plan,
                status,
                str(row["billing_provider"] or "none"),
                row["customer_email"],
                row["external_customer_id"],
                row["external_subscription_id"],
                row["current_period_end"],
                1 if row["cancel_at_period_end"] else 0,
                str(row["updated_at"] or _utc_now_iso()),
            ),
        )
    conn.execute("DROP TABLE workspace_billing")


def _migrate_002_single_user(conn: sqlite3.Connection) -> None:
    if _table_exists(conn, "collections"):
        _rebuild_collections_single_user(conn)
    if _table_exists(conn, "digests"):
        _rebuild_digests_single_user(conn)
    if _table_exists(conn, "users"):
        _rebuild_users_single_user(conn)
    _migrate_billing_to_license_state(conn)


# ---------------------------------------------------------------------------
# Version 3 — sessions, metadata, durable webhook ledger columns
# ---------------------------------------------------------------------------


def _migrate_003_billing_tables(conn: sqlite3.Connection) -> None:
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS sessions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            token_hash TEXT NOT NULL UNIQUE,
            user_id INTEGER NOT NULL,
            created_at TEXT NOT NULL,
            expires_at TEXT NOT NULL,
            revoked_at TEXT,
            last_used_at TEXT,
            ip_address TEXT,
            user_agent TEXT,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS app_meta (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS license_state (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            plan TEXT NOT NULL DEFAULT 'free',
            status TEXT NOT NULL DEFAULT 'free',
            billing_provider TEXT NOT NULL DEFAULT 'none',
            customer_email TEXT,
            external_customer_id TEXT,
            external_subscription_id TEXT,
            current_period_start TEXT,
            current_period_end TEXT,
            trial_ends_at TEXT,
            cancel_at_period_end INTEGER NOT NULL DEFAULT 0,
            last_event_at TEXT,
            last_event_id TEXT,
            updated_at TEXT NOT NULL
        )
        """
    )


def _migrate_003_sessions_and_ledger(conn: sqlite3.Connection) -> None:
    _migrate_003_billing_tables(conn)
    if _table_exists(conn, "billing_events"):
        _add_column_if_missing(conn, "billing_events", "processed_at", "TEXT")
        _add_column_if_missing(conn, "billing_events", "provider_event_at", "TEXT")
        _add_column_if_missing(conn, "billing_events", "attempts", "INTEGER NOT NULL DEFAULT 1")
        _add_column_if_missing(conn, "billing_events", "last_error", "TEXT")
        _add_column_if_missing(conn, "billing_events", "payload_sha256", "TEXT")
    else:
        conn.execute(
            """
            CREATE TABLE billing_events (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                provider TEXT NOT NULL,
                event_id TEXT NOT NULL UNIQUE,
                event_type TEXT NOT NULL,
                status TEXT NOT NULL,
                summary TEXT DEFAULT '',
                received_at TEXT NOT NULL,
                processed_at TEXT,
                provider_event_at TEXT,
                attempts INTEGER NOT NULL DEFAULT 1,
                last_error TEXT,
                payload_sha256 TEXT
            )
            """
        )
    if _table_exists(conn, "users"):
        _add_column_if_missing(conn, "users", "failed_login_attempts", "INTEGER NOT NULL DEFAULT 0")
        _add_column_if_missing(conn, "users", "locked_until", "TEXT")


# ---------------------------------------------------------------------------
# Version 4 — performance indexes
# ---------------------------------------------------------------------------


def _migrate_004_indexes(conn: sqlite3.Connection) -> None:
    indexes = [
        "CREATE INDEX IF NOT EXISTS idx_repos_language ON repositories(language)",
        "CREATE INDEX IF NOT EXISTS idx_repos_language_lower ON repositories(LOWER(language))",
        "CREATE INDEX IF NOT EXISTS idx_repos_stars ON repositories(stars DESC)",
        "CREATE INDEX IF NOT EXISTS idx_repos_lang_stars ON repositories(language, stars DESC)",
        "CREATE INDEX IF NOT EXISTS idx_repos_pushed ON repositories(pushed_at DESC)",
        "CREATE INDEX IF NOT EXISTS idx_repos_created ON repositories(created_at DESC)",
        "CREATE INDEX IF NOT EXISTS idx_snapshots_repo_time ON repo_snapshots(repo_id, recorded_at DESC, id DESC)",
        "CREATE INDEX IF NOT EXISTS idx_collection_items_col ON collection_items(collection_id)",
        "CREATE INDEX IF NOT EXISTS idx_collection_items_repo ON collection_items(repo_id)",
        "CREATE INDEX IF NOT EXISTS idx_digests_created ON digests(created_at DESC, id DESC)",
        "CREATE INDEX IF NOT EXISTS idx_sync_logs_query ON sync_logs(query, status, id DESC)",
        "CREATE INDEX IF NOT EXISTS idx_billing_events_received ON billing_events(received_at DESC, id DESC)",
        "CREATE INDEX IF NOT EXISTS idx_sessions_token_hash ON sessions(token_hash)",
        "CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id)",
        "CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at)",
    ]
    for stmt in indexes:
        conn.execute(stmt)


MIGRATIONS: list[tuple[int, str, Callable[[sqlite3.Connection], None]]] = [
    (2, "single_user_consolidation", _migrate_002_single_user),
    (3, "sessions_and_webhook_ledger", _migrate_003_sessions_and_ledger),
    (4, "performance_indexes", _migrate_004_indexes),
]


def _run_migration(conn: sqlite3.Connection, version: int, name: str, fn: Callable[[sqlite3.Connection], None]) -> None:
    """Apply one migration atomically. A failure rolls back and leaves the DB at the prior version."""
    conn.execute("BEGIN IMMEDIATE")
    try:
        applied = conn.execute(
            "SELECT 1 FROM schema_migrations WHERE version = ?", (version,)
        ).fetchone()
        if applied:
            conn.execute("COMMIT")
            return
        fn(conn)
        conn.execute(
            "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
            (version, name, _utc_now_iso()),
        )
        conn.execute("COMMIT")
    except Exception:
        conn.execute("ROLLBACK")
        raise


def _backup_before_migration(db_path: Path) -> Path:
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    backup_path = db_path.with_name(f"{db_path.name}.pre-v2-{stamp}.bak")
    with closing(sqlite3.connect(db_path, timeout=30.0)) as src:
        with closing(sqlite3.connect(backup_path, timeout=30.0)) as dst:
            src.backup(dst)
    _restrict_db_permissions(backup_path)
    return backup_path


def init_db() -> None:
    db_path = get_db_path()
    conn = sqlite3.connect(db_path, timeout=30.0, check_same_thread=False, isolation_level=None)
    conn.row_factory = sqlite3.Row
    try:
        conn.execute("PRAGMA busy_timeout = 30000;")
        conn.execute("PRAGMA journal_mode = WAL;")
        conn.execute("PRAGMA synchronous = NORMAL;")
        conn.execute("PRAGMA foreign_keys = OFF;")
        conn.execute("PRAGMA legacy_alter_table = ON;")
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS schema_migrations (
                version INTEGER PRIMARY KEY,
                name TEXT NOT NULL,
                applied_at TEXT NOT NULL
            )
            """
        )
        existing_tables = {
            str(r["name"])
            for r in conn.execute(
                "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
            ).fetchall()
        }
        applied = {
            int(r["version"])
            for r in conn.execute("SELECT version FROM schema_migrations").fetchall()
        }
        core_tables = existing_tables - {"schema_migrations"}

        if not applied and core_tables:
            # Legacy pre-versioning database: mark the legacy schema as baseline v1,
            # then let the idempotent consolidation migrations bring it up to date.
            conn.execute(
                "INSERT INTO schema_migrations (version, name, applied_at) VALUES (1, 'legacy_baseline', ?)",
                (_utc_now_iso(),),
            )
            applied.add(1)
            _backup_before_migration(db_path)
        elif not applied:
            _run_migration(conn, 1, "single_user_baseline", _create_baseline)
            applied.add(1)

        for version, name, fn in MIGRATIONS:
            if version not in applied:
                _run_migration(conn, version, name, fn)

        conn.execute("PRAGMA foreign_keys = ON;")
        conn.execute("PRAGMA legacy_alter_table = OFF;")
        violations = conn.execute("PRAGMA foreign_key_check").fetchall()
        if violations:
            raise RuntimeError(
                f"Database integrity check failed: {len(violations)} foreign key violation(s)."
            )
    finally:
        try:
            conn.execute("PRAGMA legacy_alter_table = OFF;")
        except sqlite3.Error:
            pass
        conn.close()
    _restrict_db_permissions(db_path)


@contextmanager
def get_db() -> Generator[sqlite3.Connection, None, None]:
    conn = _connect()
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Small metadata + lease helpers (app_meta)
# ---------------------------------------------------------------------------


def get_meta(conn: sqlite3.Connection, key: str) -> str | None:
    row = conn.execute("SELECT value FROM app_meta WHERE key = ?", (key,)).fetchone()
    return str(row["value"]) if row else None


def set_meta(conn: sqlite3.Connection, key: str, value: str) -> None:
    conn.execute(
        """
        INSERT INTO app_meta (key, value, updated_at) VALUES (?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
        """,
        (key, value, _utc_now_iso()),
    )


def acquire_lease(name: str, owner: str, ttl_seconds: int) -> bool:
    """Best-effort cross-process lease so only one worker runs a scheduled job."""
    key = f"lease:{name}"
    now = time.time()
    with get_db() as conn:
        conn.execute("BEGIN IMMEDIATE")
        row = conn.execute("SELECT value FROM app_meta WHERE key = ?", (key,)).fetchone()
        if row:
            try:
                lease = json.loads(row["value"])
            except (ValueError, TypeError):
                lease = {}
            if (
                isinstance(lease, dict)
                and lease.get("owner") != owner
                and float(lease.get("expires_at") or 0) > now
            ):
                return False
        set_meta(
            conn,
            key,
            json.dumps({"owner": owner, "expires_at": now + max(30, int(ttl_seconds))}),
        )
    return True


def release_lease(name: str, owner: str) -> None:
    key = f"lease:{name}"
    with get_db() as conn:
        row = conn.execute("SELECT value FROM app_meta WHERE key = ?", (key,)).fetchone()
        if not row:
            return
        try:
            lease = json.loads(row["value"])
        except (ValueError, TypeError):
            lease = {}
        if isinstance(lease, dict) and lease.get("owner") == owner:
            conn.execute("DELETE FROM app_meta WHERE key = ?", (key,))
