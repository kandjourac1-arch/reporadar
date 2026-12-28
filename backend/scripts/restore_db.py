"""Restore a verified SQLite backup, keeping a safety copy of the current database.

Usage:
    python backend/scripts/restore_db.py backups/reporadar-....db --confirm
    python backend/scripts/restore_db.py backups/reporadar-....db --db backend/reporadar.db --confirm

Stop the backend first. `--backup <file>` is accepted too.

The backup is integrity-checked first. The current database is copied aside as
``<db>.pre-restore-<timestamp>.bak`` before the verified backup is installed.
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

from scripts.backup_db import _restrict, verify_sqlite_file  # noqa: E402


def restore_database(
    backup_path: str | Path,
    db_path: str | Path,
    *,
    confirm: bool = False,
) -> dict[str, str]:
    source = Path(backup_path).expanduser().resolve()
    target = Path(db_path).expanduser().resolve()
    if not source.exists():
        raise FileNotFoundError(f"Backup not found: {source}")
    if source == target:
        raise ValueError("Backup path and target database path must differ.")
    if not confirm:
        raise PermissionError("Restore is destructive: pass --confirm to proceed.")

    verify_sqlite_file(source)
    target.parent.mkdir(parents=True, exist_ok=True)

    safety_backup = ""
    if target.exists():
        stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
        safety_path = target.with_name(f"{target.name}.pre-restore-{stamp}.bak")
        with closing(sqlite3.connect(target, timeout=30.0)) as src:
            with closing(sqlite3.connect(safety_path, timeout=30.0)) as dst:
                src.backup(dst)
        verify_sqlite_file(safety_path)
        _restrict(safety_path)
        safety_backup = str(safety_path)

    tmp_target = target.with_name(target.name + ".restore.tmp")
    try:
        with closing(sqlite3.connect(source, timeout=30.0)) as src:
            with closing(sqlite3.connect(tmp_target, timeout=30.0)) as dst:
                src.backup(dst)
        verify_sqlite_file(tmp_target)
        os.replace(tmp_target, target)
        _restrict(target)
    finally:
        if tmp_target.exists():
            try:
                tmp_target.unlink()
            except OSError:
                pass

    # Stale WAL/SHM sidecars must not be paired with the restored database.
    for suffix in ("-wal", "-shm"):
        sidecar = Path(str(target) + suffix)
        if sidecar.exists():
            try:
                sidecar.unlink()
            except OSError:
                pass
    verify_sqlite_file(target)
    return {"restored": str(target), "backup": str(source), "safety_backup": safety_backup}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Restore a verified REPORADAR SQLite backup.")
    parser.add_argument("backup_file", nargs="?", help="Path to the verified backup file.")
    parser.add_argument("--backup", default=None, help="Same as the positional argument.")
    parser.add_argument("--db", default=None, help="Target SQLite database path.")
    parser.add_argument(
        "--confirm",
        "--yes",
        dest="confirm",
        action="store_true",
        help="Required acknowledgement that the current database will be replaced.",
    )
    args = parser.parse_args(argv)
    backup = args.backup or args.backup_file
    if not backup:
        parser.error("the path of the backup file to restore is required")

    target = args.db
    if not target:
        from app.config import settings

        target = settings.database_path
    try:
        result = restore_database(backup, target, confirm=args.confirm)
    except Exception as exc:  # noqa: BLE001 - CLI boundary
        print(f"Restore failed: {exc}", file=sys.stderr)
        return 1
    print(f"Restored and verified: {result['restored']}")
    if result["safety_backup"]:
        print(f"Previous database saved as: {result['safety_backup']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
