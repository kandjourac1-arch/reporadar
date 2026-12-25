# Changelog

## [0.1.2] - 2026-12-25
### Added
- Snapshot retention/purge endpoint (`POST /api/settings/maintenance/purge-snapshots`) with `VACUUM` and UI controls in Settings.
- WAL-safe SQLite backup download (`GET /api/settings/backup`).
- CSV export for collections (`GET /api/collections/{id}/export/csv`) with formula-injection protection.
- Side-by-side Viral Score breakdown comparison chart (`CollectionViralCompare`) in Collections.
- GitHub Actions CI workflow (`.github/workflows/ci.yml`) running `pytest`, `npm test`, and `npm run build`.

## [0.1.1] - 2026-12-25
### Fixed & Hardened
- Added missing Python package markers (`__init__.py`) and `backend/pytest.ini`.
- Loaded `backend/.env` deterministically via `BACKEND_DIR`, stripped blank `GITHUB_TOKEN` values, added SQLite `busy_timeout`, WAL mode, and query indexes.
- Eliminated N+1 SQLite snapshot queries with batched fetches (`_batch_snapshots`, `get_repositories_by_ids`).
- Deduplicated identical snapshots recorded within 60 seconds and enforced global sorting/pagination for `sort_by=viral` and category filtering.
- Reused `httpx.AsyncClient` per sync/analysis, added path-segment validation (`validate_repo_segment`), proper `429` rate-limit detection, and `409` empty-repo handling.
- Fixed `pyproject.toml` dependency parsing using stdlib `tomllib` and added `go.mod` support.
- Replaced substring trend matching with word-boundary regex rules to eliminate false positives (`ci`, `ui`, `rag`, `gui`, `cli`).
- Added TTL sync caching (`CACHE_TTL_SECONDS`, `force` flag) and accurate 24h `first_seen` count on Dashboard.
- Added saved offline intelligence report listing, Markdown export with safe `Content-Disposition` headers, collection delete endpoint, JSON/Markdown exports, and Ollama reachability check.
- Updated frontend with lazy-loaded route chunks, Vite vendor splitting (`charts`, `icons`), `ViralScorePanel` breakdown bars, historical snapshot charts, full Trending filters, save-to-collection modal, comparison table, Idea Generator repo picker/Ollama toggle/exports, Settings DB size & sync logs, URL protocol validation, and clearer offline/error states.
- Added `start-backend.bat` and `start-frontend.bat` Windows 11 launch scripts.

## [0.1.0] - 2026-12-23
### Added
- Initial FastAPI + SQLite backend, GitHub REST client, Viral Score engine, Repository Intelligence analyzer, Trend Detector, Idea Generator, Collections with Markdown export.
- React + TypeScript + Tailwind CSS Dark AMOLED frontend.
- Initial `pytest` and `vitest` test files.
