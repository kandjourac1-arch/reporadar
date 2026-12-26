import os
import sqlite3
from contextlib import closing, contextmanager
from pathlib import Path
from typing import Generator

from app.config import settings


def get_db_path() -> Path:
    path = Path(settings.database_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    return path


def _connect() -> sqlite3.Connection:
    conn = sqlite3.connect(get_db_path(), timeout=10.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA busy_timeout = 5000;")
    conn.execute("PRAGMA foreign_keys = ON;")
    return conn


def _restrict_db_permissions(path: Path) -> None:
    try:
        if path.exists():
            os.chmod(path, 0o600)
    except OSError:
        pass


def _table_columns(conn: sqlite3.Connection, table_name: str) -> set[str]:
    rows = conn.execute(f"PRAGMA table_info({table_name})").fetchall()
    return {str(r["name"]) for r in rows}


def _migrate_workspace_isolation(conn: sqlite3.Connection) -> None:
    """Idempotently add workspace_id columns and per-workspace uniqueness to legacy DBs."""
    col_cols = _table_columns(conn, "collections")
    if "workspace_id" not in col_cols:
        conn.execute("PRAGMA foreign_keys = OFF;")
        try:
            conn.executescript(
                """
                CREATE TABLE collections_new (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    workspace_id TEXT NOT NULL DEFAULT 'default',
                    name TEXT NOT NULL,
                    description TEXT DEFAULT '',
                    created_at TEXT NOT NULL,
                    UNIQUE(workspace_id, name)
                );
                INSERT INTO collections_new (id, workspace_id, name, description, created_at)
                SELECT id, 'default', name, description, created_at FROM collections;
                DROP TABLE collections;
                ALTER TABLE collections_new RENAME TO collections;
                """
            )
        finally:
            conn.execute("PRAGMA foreign_keys = ON;")

    digest_cols = _table_columns(conn, "digests")
    if "workspace_id" not in digest_cols:
        conn.execute("ALTER TABLE digests ADD COLUMN workspace_id TEXT NOT NULL DEFAULT 'default';")

    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_collections_workspace ON collections(workspace_id);"
    )
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_digests_workspace ON digests(workspace_id, created_at DESC, id DESC);"
    )


def init_db() -> None:
    db_path = get_db_path()
    with closing(_connect()) as conn:
        conn.execute("PRAGMA journal_mode = WAL;")
        conn.executescript(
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
            );

            CREATE INDEX IF NOT EXISTS idx_repos_language
                ON repositories(language);
            CREATE INDEX IF NOT EXISTS idx_repos_stars
                ON repositories(stars DESC);
            CREATE INDEX IF NOT EXISTS idx_repos_pushed
                ON repositories(pushed_at DESC);

            CREATE TABLE IF NOT EXISTS discovery_cache (
                cache_key TEXT PRIMARY KEY,
                payload TEXT NOT NULL,
                cached_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS repo_snapshots (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                repo_id INTEGER NOT NULL,
                stars INTEGER NOT NULL,
                forks INTEGER NOT NULL,
                open_issues INTEGER NOT NULL,
                watchers INTEGER NOT NULL,
                recorded_at TEXT NOT NULL,
                FOREIGN KEY (repo_id) REFERENCES repositories(id) ON DELETE CASCADE
            );

            CREATE INDEX IF NOT EXISTS idx_snapshots_repo_time
                ON repo_snapshots(repo_id, recorded_at DESC, id DESC);

            CREATE TABLE IF NOT EXISTS repo_analyses (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                repo_id INTEGER NOT NULL UNIQUE,
                report_json TEXT NOT NULL,
                analyzed_at TEXT NOT NULL,
                FOREIGN KEY (repo_id) REFERENCES repositories(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS collections (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                workspace_id TEXT NOT NULL DEFAULT 'default',
                name TEXT NOT NULL,
                description TEXT DEFAULT '',
                created_at TEXT NOT NULL,
                UNIQUE(workspace_id, name)
            );

            CREATE TABLE IF NOT EXISTS collection_items (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                collection_id INTEGER NOT NULL,
                repo_id INTEGER NOT NULL,
                notes TEXT DEFAULT '',
                added_at TEXT NOT NULL,
                UNIQUE(collection_id, repo_id),
                FOREIGN KEY (collection_id) REFERENCES collections(id) ON DELETE CASCADE,
                FOREIGN KEY (repo_id) REFERENCES repositories(id) ON DELETE CASCADE
            );

            CREATE INDEX IF NOT EXISTS idx_collection_items_col
                ON collection_items(collection_id);

            CREATE TABLE IF NOT EXISTS sync_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                query TEXT NOT NULL,
                repos_count INTEGER NOT NULL,
                status TEXT NOT NULL,
                error_message TEXT,
                synced_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS digests (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                workspace_id TEXT NOT NULL DEFAULT 'default',
                title TEXT NOT NULL,
                edition_label TEXT DEFAULT '',
                output_language TEXT NOT NULL DEFAULT 'fr',
                payload_json TEXT NOT NULL,
                created_at TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_digests_created
                ON digests(created_at DESC, id DESC);

            CREATE TABLE IF NOT EXISTS workspace_billing (
                workspace_id TEXT PRIMARY KEY,
                plan TEXT NOT NULL DEFAULT 'free',
                status TEXT NOT NULL DEFAULT 'active',
                billing_provider TEXT NOT NULL DEFAULT 'none',
                customer_email TEXT,
                external_customer_id TEXT,
                external_subscription_id TEXT,
                current_period_end TEXT,
                cancel_at_period_end INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS billing_events (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                provider TEXT NOT NULL,
                event_id TEXT NOT NULL UNIQUE,
                event_type TEXT NOT NULL,
                status TEXT NOT NULL,
                summary TEXT DEFAULT '',
                received_at TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_billing_events_received
                ON billing_events(received_at DESC, id DESC);

            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                email TEXT NOT NULL UNIQUE,
                password_hash TEXT NOT NULL,
                workspace_id TEXT NOT NULL,
                role TEXT NOT NULL DEFAULT 'user',
                created_at TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_users_email
                ON users(email);
            """
        )
        _migrate_workspace_isolation(conn)
        conn.commit()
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
