"""Root convenience wrapper for backend/scripts/restore_db.py."""
from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "backend"))

from scripts.restore_db import main, restore_database  # noqa: E402,F401

if __name__ == "__main__":
    raise SystemExit(main())
