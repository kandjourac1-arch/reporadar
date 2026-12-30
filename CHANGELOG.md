# Changelog

## [Unreleased]

### Changed
- Building the interface from source now needs Node.js 22.12 or later. The Docker images are not affected.

### Security
- Vite 8 and Vitest 5 replace versions with known vulnerabilities in the development tools. The built application was not affected.

### Dependencies
- TypeScript 7, `@vitejs/plugin-react` 6, Lucide 1.97, FastAPI 0.170, anyio 4.17 and python-dotenv 1.2.5.

## [0.2.0] - 2026-12-29 — Local single-user hardening

### Removed
- Billing: the Free/Pro license, the Stripe and Lemon Squeezy webhooks, checkout and portal, the `/api/billing` routes, the "Plans & License" page and every plan limit. A single-owner local app has nobody to bill. Everything that `ENFORCE_PLANS=false` (the default) unlocked stays available to everyone.
- The settings `ENFORCE_PLANS`, `BILLING_PROVIDER`, `STRIPE_*`, `LEMON_SQUEEZY_*`, `CHECKOUT_URL_PRO`, `BILLING_PORTAL_URL` and `WEBHOOK_MAX_BODY_BYTES` are ignored if still present in a `.env` file. API fields `current_plan`, `enforce_plans` and `locked_formats` are gone.
- Nothing is deleted from existing databases: the `license_state` and `billing_events` tables stay, unused.

The entries below describe the release as it was before this removal.

### Security
- `AUTH_REQUIRED` now defaults to `true`; one-time owner setup (`POST /api/auth/setup`) replaces public registration. Opaque `srs_…` session tokens are stored only as HMAC-SHA256 hashes with a persistent generated pepper (`app_meta`) and expire/revoke cleanly.
- Browser sessions use HttpOnly SameSite=Strict `reporadar_session` cookies plus CSRF double-submit (`reporadar_csrf` / `X-CSRF-Token`) and Origin validation; the SPA no longer keeps bearer tokens in `localStorage`. Bearer tokens remain accepted for local scripts.
- DB-backed login lockout, logout, and change-password (revokes other sessions).
- Removed `/api/billing/plan/simulate` and the raw SQLite download (`/api/settings/backup`). Added owner-only JSON export (`GET /api/settings/export`) excluding users, sessions, `app_meta`, license and billing events, plus local `scripts/backup_db.py` / `scripts/restore_db.py` (integrity checks, confirmation, safety backup).
- Destructive snapshot purge requires `confirm=true` and is owner-only; `VACUUM` moved to an explicit owner-only `POST /api/settings/maintenance/compact`.
- Rate limiters added for setup, forced sync, search/discover/resolve/search-all, digests, ideas; proxy headers trusted only from `TRUSTED_PROXIES`.
- Hardened Stripe and Lemon Squeezy webhooks (signature verification, bounded bodies, transactional ledger, idempotency, out-of-order protection, retries, full-refund revocation) and removed `team` plans.
- Markdown/digest escaping, URL sanitization and CSV formula-injection protections extended across all exports.
- Docker Compose binds nginx to `127.0.0.1:8080`, keeps backend internal, defaults `AUTH_REQUIRED=true`, and runs non-root/read-only with dropped capabilities; nginx adds CSP/COOP/CORP and hides server headers.

### Changed
- Single-user data model: removed workspace/tenant columns and concepts from schema, SQL, services, routers, schemas and UI. Versioned migrations v2–v4 consolidate legacy multi-workspace databases (with pre-migration backup and atomic rollback); fresh databases use the final schema.
- Billing now models a local Free/Pro license (`license_state`) with truthful feature flags and limits; plans list only Free and Pro; checkout/portal are created server-side (Stripe API, Lemon Squeezy hosted link, or static configured links) and fail closed when unconfigured.
- Frontend: cookie/CSRF API client, owner setup/login/logout/change-password account page, license-focused Plans page with real checkout/portal calls, Settings export/compact/confirmed purge controls, and truthful local-server labels.

- Viral Score: growth is measured only between snapshots at least 24 h apart, and provisional and measured scores share one per-day scale. A second sync a few minutes after the first no longer sinks every score.
- Viral Score formula (scores are not comparable with earlier versions): stars were counted twice, because GitHub's `watchers_count` is a copy of the star count, so community signals now use open issues and pull requests only. "Consistency", which rewarded syncing more often, is replaced by growth relative to the repository's size (`breakdown.consistency` is now `breakdown.relative_growth` in the API). Saved analysis reports show the current score. Star and fork curves are also less steep: among freshly trending repositories, the 35-point star component was at its maximum for every one of them.
- Idea Generator without Ollama: briefs are now templates filled from each repository's description, language, topics, license and saved intelligence report, and are labelled as templates. Before, unrelated selections got the same features and roadmaps, one name could read "Creative&Workbench", and `difficulty` was invented (it is now empty). With Ollama, long answers are no longer cut at 4,000 characters (which made them unreadable), and the interface says when templates are shown instead.
- The interface opens on the setup/login screen when a session is required, shows the real state and version of the local server, and explains the return from checkout.
- `CHECKOUT_URL_PRO` takes precedence over the generated Lemon Squeezy link.

### Fixed — reliability audit
- First launch crashed on the shipped `.env.example` (`COOKIE_SECURE=`); empty values now mean "default", lists accept commas, and a relative `DATABASE_PATH` no longer depends on the launch directory.
- `AUTH_REQUIRED=false` accepted writes from any website, and any `Host` name (DNS rebinding). Both are refused (`ALLOWED_HOSTS` adds names).
- Syncs: a repository recreated under the same name aborted the whole batch; replayed cache pages overwrote newer metrics; category syncs searched the category label instead of its keywords; one exception stopped automatic syncs for good.
- Search: `stars:<n`, exact values and ranges are honoured locally; GitLab filters by language on the server; late answers no longer replace newer results.
- Renamed GitHub repositories are followed (same host only, so the token never leaks); a rejected `GITHUB_TOKEN` is explained.
- Repository Intelligence: a refresh during an outage keeps the saved report instead of overwriting it with an empty one, and data that could not be read is reported as unknown, not as missing. Tests and manifests are found in repositories with more than 40 root entries.
- Billing: current Stripe and Lemon Squeezy payload shapes; events about other products or customers no longer change the license; the checkout e-mail is encoded.
- Collections keep their note when a repository is saved again; shared posts never cut links; Ollama text lists are no longer split into characters.
- Docker: build contexts exclude secrets, databases and `.venv`; Compose forwards every documented variable; nginx no longer rate-limits session checks; the theme script complies with the CSP. Windows launchers use CRLF.
- `restore_db.py` accepts the backup path as documented.

### Dependencies
- React 19, Recharts 3 and Lucide 1.
- Releases publish ready-made Docker images for amd64 and arm64 on GitHub Container Registry.

### Performance
- Compact SQL snapshot stats for Viral Score, SQL-side repository filters, indexed timeline baseline lookup, single-transaction batch upserts, cross-process scheduler lease, and v4 query-path indexes.
- Pinned backend dependencies to the tested versions (`backend/requirements.txt`).

### Fixed
- Windows test-suite hang caused by per-request event loops in `TestClient` exhausting ephemeral loopback ports; tests share one portal from `backend/tests/conftest.py` (test-only).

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
