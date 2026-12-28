"""Create a consistent, verified, permission-restricted SQLite backup.

Usage:
    python backend/scripts/backup_db.py
    python backend/scripts/backup_db.py --db backend/reporadar.db --output backups/

The backup uses SQLite's online backup API (safe while the app is running), then
runs PRAGMA integrity_check on the destination copy before reporting success.
"""
from __future__ import annotations

import argparse
import os
import sqlite3
import sys
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))


def _restrict(path: Path) -> None:
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass


def verify_sqlite_file(path: Path) -> str:
    if not path.exists():
        raise FileNotFoundError(f"SQLite file not found: {path}")
    with closing(sqlite3.connect(f"file:{path}?mode=ro", uri=True, timeout=15.0)) as conn:
        result = conn.execute("PRAGMA integrity_check;").fetchone()
    value = str(result[0]) if result else "unknown"
    if value.lower() != "ok":
        raise RuntimeError(f"SQLite integrity check failed for {path}: {value}")
    return value


def backup_database(db_path: str | Path, output: str | Path | None = None) -> Path:
    source = Path(db_path).expanduser().resolve()
    if not source.exists():
        raise FileNotFoundError(f"Database not found: {source}")

    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    destination_arg = Path(output).expanduser().resolve() if output else source.parent / "backups"
    if destination_arg.suffix.lower() in (".db", ".sqlite", ".sqlite3", ".bak"):
        destination = destination_arg
        destination.parent.mkdir(parents=True, exist_ok=True)
    else:
        destination_arg.mkdir(parents=True, exist_ok=True)
        destination = destination_arg / f"{source.stem}-{stamp}.db"

    tmp_destination = destination.with_name(destination.name + ".tmp")
    try:
        with closing(sqlite3.connect(source, timeout=30.0)) as src:
            with closing(sqlite3.connect(tmp_destination, timeout=30.0)) as dst:
                src.backup(dst)
        verify_sqlite_file(tmp_destination)
        os.replace(tmp_destination, destination)
        _restrict(destination)
    finally:
        if tmp_destination.exists():
            try:
                tmp_destination.unlink()
            except OSError:
                pass
    return destination


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Create a verified local REPORADAR SQLite backup.")
    parser.add_argument("--db", default=None, help="Path to the source SQLite database.")
    parser.add_argument("--output", default=None, help="Backup file or destination directory.")
    args = parser.parse_args(argv)

    db_path = args.db
    if not db_path:
        from app.config import settings

        db_path = settings.database_path
    try:
        result = backup_database(db_path, args.output)
    except Exception as exc:  # noqa: BLE001 - CLI boundary
        print(f"Backup failed: {exc}", file=sys.stderr)
        return 1
    print(f"Backup created and verified: {result}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
