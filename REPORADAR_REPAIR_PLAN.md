# REPORADAR — Repair & Refactoring Plan

Date: 2026-12-28
Baseline version: `0.1.2` (`kandjourac1-arch/reporadar`, commit `20a4773`)
Target: reliable, secure, maintainable, high-performance, fully functional **local single-user** application (not a SaaS).

> Note: `REP0RADAR_AUDIT.md` was not present at the workspace root when this repair started. The findings below are reconstructed from the prior audit report provided in the project conversation (baseline score ≈ 54/100) and re-checked against the source tree. No audit finding is silently dropped; deferred or externally blocked items are called out explicitly.

## 1. Scope & Constraints

- Preserve the stack: FastAPI + SQLite + React 18 / TypeScript / Vite / Tailwind.
- Local single-user product: no multi-tenancy, no public registration, no SaaS org/team/admin infrastructure, no mandatory external auth or cloud dependency.
- Keep and finish both Stripe and Lemon Squeezy licensing through one internal interface (local license/subscription state).
- Never perform destructive/irreversible data actions, real payments, publishing/deploying, or external account changes without explicit confirmation.
- Tests use isolated temporary databases and mocks only; live payment provider verification is blocked by the absence of real credentials/test accounts.
- Use the minimum tokens practical while keeping evidence traceable.

## 2. Prioritized Findings & Planned Corrections

### P0 — Security / Data Safety Blockers

| ID | Finding | Root cause | Planned fix | Verification |
|----|---------|------------|-------------|--------------|
| P0-1 | Authentication disabled by default (`AUTH_REQUIRED=false`) gives unauthenticated admin access. | Permissive local default; anonymous owner bypass. | Default `AUTH_REQUIRED=true`; first-run owner setup (`POST /api/auth/setup`), no public register; explicit `AUTH_REQUIRED=false` only as documented local bypass. | Auth-required tests cover every protected route (401), setup, login, logout, role checks. |
| P0-2 | JWT secret ephemeral/process-local and weak default secret possible. | Random secret per process; no persistent storage. | Opaque session tokens (`srs_…`), only HMAC-SHA256 hashes stored; persistent auto-generated secret in `app_meta`; explicit weak/short `AUTH_SECRET` rejected at startup; sessions expiring and revocable. | Auth tests: restart/persistence, tampered/expired/revoked tokens, config validation. |
| P0-3 | Docker publishes backend/nginx on all interfaces; default no-auth; proxy headers trusted unconditionally. | `ports: 8080:8080`, `AUTH_REQUIRED:-false`, peer IP used directly. | Compose binds `127.0.0.1:8080:8080`, backend not published, `AUTH_REQUIRED=true`, `TRUSTED_PROXIES` CIDRs, non-root, `cap_drop: ALL`, `no-new-privileges`, read-only where possible. | Compose/Dockerfile review; settings unit test for trusted-proxy IP resolution. |
| P0-4 | `/api/settings/backup` downloads raw SQLite DB including user password hashes, sessions, secrets in `app_meta`. | Backup implemented as raw DB file export. | Remove raw DB HTTP export; admin-only JSON data export excluding users, sessions, app_meta, billing secrets/hashes; add local `scripts/backup_db.py` and `scripts/restore_db.py` using SQLite online backup + integrity checks + restrictive permissions. | API test proves export excludes secrets/hashes; backup/restore script test. |
| P0-5 | Webhook idempotency marks events processed before handling; retries can be lost; out-of-order events overwrite state; unsafe fallbacks. | Event ledger semantics incomplete; price/variant mapping permitted metadata fallback. | Insert `processing` → apply state + mark `processed` atomically; failures mark `failed` and return 500 for provider retry; reclaim failed/stale processing; duplicates return duplicate; ignore stale events via `license_state.last_event_at`; verified price/variant mapping only; full-refund handling; paid-checkout-only; expired normalization. | Mocked signed Stripe/Lemon tests: invalid/expired signatures, duplicates, retries after failure, out-of-order, refund, cancellation, expiry, unknown price/variant fail-closed. |
| P0-6 | `/api/billing/plan/simulate` mutates plan without payment. | Preview endpoint left enabled. | Remove endpoint and UI usage. | OpenAPI test asserts route absent; tests use signed webhooks / mocks only. |
| P0-7 | Open purge endpoint / unvalidated destructive maintenance; inline blocking `VACUUM`. | Maintenance endpoint lacks confirmation; VACUUM inside purge. | Purge requires `confirm=true`, admin-only; remove inline VACUUM; add admin-only `POST /api/settings/maintenance/compact` using dedicated connection outside transaction. | Purge/compact tests; OpenAPI assertions. |
| P0-8 | Rate-limit IP spoofing and unprotected expensive endpoints. | `X-Forwarded-For`/`X-Real-IP` trusted from any peer; limiters only on auth/sync. | Trust proxy headers only from configured `TRUSTED_PROXIES`; add limiters on search/discover/resolve/search-all/sync refreshes/intelligence refresh/ideas/digest; bounded limiter storage. | Unit tests for client IP with trusted/untrusted peer; limiter tests. |
| P0-9 | Local auth CSRF/XSS token exposure: token in `localStorage`; no global 401 handling. | SPA stores Bearer token; no cookie/CSRF flow. | HttpOnly `SameSite=Strict` session cookie (Secure on HTTPS) + double-submit CSRF cookie/header + Origin check for cookie mutations; frontend drops `localStorage` token and uses credentials; global 401 resets to login/setup. | Backend CSRF tests; frontend tests/build. |
| P0-10 | Markdown/HTML export injection & URL sanitization gaps. | Partial escaping; unsafe URLs/fields in Markdown/collection exports. | Escape all untrusted Markdown fields (title, edition, intro, repo fields, notes, descriptions, trends, warnings); sanitize URLs; keep HTML escaping and sandbox CSP; use `settings.github_api_base` in discovery. | Tests with adversarial repo metadata, notes, titles, URLs. |

### P1 — Data Integrity, Architecture, Billing Correctness

| ID | Finding | Root cause | Planned fix | Verification |
|----|---------|------------|-------------|--------------|
| P1-1 | Workspace/tenant complexity leaks into tables, SQL, auth, plans, UI. | Half-finished multi-tenant migration. | Versioned migrations: v2 consolidates legacy workspace data into single-user tables (preserving rows, disambiguating duplicate collection names, choosing best legacy billing state, keeping backup `.pre-v2-*.bak`); v3 sessions/meta/webhook ledger/lockout columns; v4 indexes. Fresh DBs use final shape; atomic migrations, rollback on failure, `quick_check`/FK integrity checks. | Migration tests with legacy multi-workspace SQLite fixture; failure rollback test; fresh DB test. |
| P1-2 | Billing state model mixes SaaS plan limits with local license; unimplemented features advertised (`api_access`, `team_workspaces`, `scheduled_reports`). | Product pivot incomplete. | Plans `free`/`pro` only; truthful feature flags/limits; single-row `license_state`; statuses `free|trial|active|past_due|canceled|expired|refunded`; lazy expiry normalization; unified billing service and checkout/portal for Stripe + Lemon Squeezy + hosted URL fallback; offline-verification limits documented. | Billing unit/API tests; OpenAPI/billing report. |
| P1-3 | Stripe/Lemon webhook edge cases: renewal recovery, cancellation-at-period-end, refunds, partial refunds, plan mapping, out-of-order. | Incomplete mapping and state handling. | As P0-5 plus provider-specific status/renewal/cancel/refund mappings and preservation of existing identifiers/periods when incoming payload omits them. | Expanded webhook test matrix (mocked). |
| P1-4 | Brute-force login protection missing; no logout/change password/logout-all. | Auth MVP only. | DB lockout (`failed_login_attempts`, `locked_until`) after configurable failures; IP + account rate limits; logout, logout-all, change-password (revokes other sessions); session cleanup. | Auth tests for lockout, logout revocation, password change revocation. |
| P1-5 | Frontend auth/account UX built around public register + localStorage; admin/settings/backup UI mismatched. | Old SaaS frontend. | AccountPage setup/login/logout/change-password; cookie-based API client; role gating; SettingsPage removes raw DB download, adds JSON export + confirm/compact controls; BillingPage removes simulate, adds checkout/portal truthfulness and license history. | Frontend tests + `npm run build` + manual code review. |
| P1-6 | Database concurrency/WAL/backup integrity gaps; scheduler runs in every worker. | No cross-process lease; naive init. | WAL + busy_timeout + `synchronous=NORMAL`; integrity checks; backup before migration; cross-process `app_meta` lease for auto-sync; batch upserts; safe email/row schemas; `PRAGMA quick_check`. | Scheduler lease unit test; migration integrity tests. |
| P1-7 | Configuration debt: dead `database_url`, misleading billing flags, undocumented envs. | Config drift. | Remove dead setting; add documented env defaults in `.env.example` files; validate ranges (token TTL, lockout, webhook size); optional `ENABLE_DOCS`. | Config tests + docs review. |

### P2 — Performance & Scalability

| ID | Finding | Root cause | Planned fix | Verification |
|----|---------|------------|-------------|--------------|
| P2-1 | `_batch_snapshots` loads every snapshot row for every listed repo. | Full-history eager loading for Viral Score. | `_batch_snapshot_stats`: fetch only newest + oldest snapshot + window count via SQL; pass compact stats + `snapshot_count` to `compute_viral_score`. | Unit tests equivalence; before/after benchmark. |
| P2-2 | `query_repositories` loads all matching repositories and all snapshots for any search/viral/category/topic query. | Python-side filtering/sorting after full hydration. | Push topics filter into SQL; filter category/relevance/viral on lightweight rows; sort/slice before fetching snapshots; fetch snapshots only for page (or compact stats for viral sort); align `period` to `created_at` (matching GitHub `created:>=`). | Functional tests for search/filter/pagination/viral/category/topics; benchmark. |
| P2-3 | `get_star_timeline` scans entire snapshot history. | Full table load then Python loop. | Cutoff query plus latest-before-cutoff baseline per repo (indexed correlated lookup); carry forward baseline totals. | Existing timeline carry-forward test + benchmark. |
| P2-4 | Inline `VACUUM` stalls purge transaction/connection pool. | VACUUM in request path inside purge. | Remove inline VACUUM; explicit compact endpoint; WAL checkpoint. | Purge/compact tests. |
| P2-5 | Sync loop opens a DB connection/transaction per repo; multiple workers duplicate scheduler runs. | Per-repo upsert; no lease. | `upsert_many_repositories` single transaction; scheduler lease (`acquire_lease`/`release_lease`) with unique owner; offload blocking external calls where practical. | Batch upsert tests; lease tests; benchmark. |
| P2-6 | Missing indexes for common query paths. | No migration/index strategy. | v4 indexes on language, stars, pushed/created, snapshots `(repo_id, recorded_at DESC, id DESC)`, collection items, digests, sync logs, billing events, sessions. | `EXPLAIN QUERY PLAN` spot checks + benchmark. |
| P2-7 | `search_all` total count inflation and provider fallbacks. | Summing page counts with GitHub total. | Report accurate result count for merged page (`len(unique)`) unless authoritative; keep `sources` per provider and `has_next`; fetch GitHub via configured API base. | Tests for merged search totals and custom GitHub base. |

### P3 — Maintainability, Truthfulness, Docs & Tooling

| ID | Finding | Root cause | Planned fix | Verification |
|----|---------|------------|-------------|--------------|
| P3-1 | Misleading offline labels/copy; unimplemented Pro features promoted. | UI copy ahead of backend. | Truthful labels: local index/offline cache vs live GitHub; remove unimplemented flags from plans, UI, tests; document offline/license verification limits. | Frontend tests/build; copy review. |
| P3-2 | Backend tests encode old multi-tenant/permissive behavior; TestClient hang on Windows sequential use. | Tests reflect obsolete SaaS rules; new portal per request. | Rewrite tests for local single-user model and new security controls; use `with TestClient(app) as client:` to share lifespan/portal; isolated temp DBs; ensure no leftover temp files. | Full `pytest` run with output captured (no fabricated results). |
| P3-3 | Frontend test coverage thin; no lint/type tooling. | MVP shortcuts. | Keep Vitest tests updated; run TypeScript build (`tsc -b && vite build`); add focused tests for auth/CSRF helper behavior if practical; document optional lint tooling without bloating dependencies. | `npm test`, `npm run build` outputs. |
| P3-4 | Unpinned Python dependencies; Dependabot PR backlog. | Broad version ranges. | Pin tested top-level versions compatible with current venv; document update process (no external PR actions taken). | `pip check`/install sanity. |
| P3-5 | Documentation/report gap; missing audit baseline file. | Docs not updated after pivot. | Update README/SECURITY/CHANGELOG; author required reports: Security, Architecture, Billing, Performance, Final Repair (20 sections, evidence-based statuses and score). | Document review. |
| P3-6 | Cleanup of stale generated artifacts/scripts. | Local deck artifacts tracked/untracked. | Do not delete user data/output without confirmation; document artifacts; remove only temporary test artifacts created during repair; keep pre-existing user modifications to frontend files intact. | `git status` review. |

## 3. Execution Order & Dependencies

1. Schema migrations v2–v4 + DB helpers (`db.py`), config hardening.
2. Auth/session/CSRF/lockout (`services/auth.py`, `routers/auth.py`, schemas).
3. Billing rebuild (`services/billing.py`, `routers/billing.py`, schemas) + remove simulate.
4. Single-user refactor of routers/services (collections, digests, dashboard, ideas, intelligence, trending, settings, digest_generator).
5. Security & performance refactors (`security.py`, `repo_store.py`, `viral_score.py`, `discovery.py`, `scheduler.py`, `github_client.py`).
6. Frontend auth/cookie/CSRF/account/billing/settings/offline copy updates.
7. Docker/nginx/config examples/scripts.
8. Tests rewrite/additions (backend + frontend), full execution.
9. Before/after benchmarks on a copy of the pre-repair backup vs repaired code.
10. Reports and documentation.

## 4. Explicit Exclusions / Blocked Items

- **Live Stripe / Lemon Squeezy checkout, webhook delivery, refunds, renewals**: `BLOCKED BY EXTERNAL REQUIREMENT` — no real provider credentials or test accounts. Verified via signed mock payloads and mocked provider API clients only; no real payments or external account changes.
- **Real cloud deployment / publishing**: not performed (out of local scope; requires user confirmation).
- **Deleting existing user data or generated deck/output artifacts**: not performed; pre-existing uncommitted frontend changes are preserved.
- **Browser E2E against real payment providers**: blocked as above; local frontend/backend build and unit tests executed.

## 5. Acceptance Criteria

- All protected API routes require auth by default; first-run setup works; CSRF/cookies/session revocation/lockout tested.
- No secrets returned by any API; backup export is JSON-only data without credentials/hashes; raw DB backup available only through local scripts.
- Stripe and Lemon Squeezy webhooks are signature-verified, idempotent, retry-safe, ordered, and auditable through mock tests.
- Legacy workspace data migrates without silent loss and with a backup; fresh DB migration passes integrity checks.
- Performance improvements demonstrated with before/after measurements; tests/builds executed and honestly reported.
- Required reports delivered with accurate statuses and evidence-based score.
