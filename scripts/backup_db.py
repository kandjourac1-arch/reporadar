"""Root convenience wrapper for backend/scripts/backup_db.py."""
from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "backend"))

from scripts.backup_db import backup_database, main  # noqa: E402,F401

if __name__ == "__main__":
    raise SystemExit(main())
