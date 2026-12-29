# Architecture Overview

REPORADAR is a lightweight, **local-first, single-user monolith** optimized for modest hardware
(Intel i7-8650U, 8 GB RAM, integrated graphics, SSD). There is no multi-tenant workspace layer:
one local database holds one owner account, one license, and all user data.

## System Diagram

```mermaid
flowchart LR
    UI["React + TypeScript SPA (Vite :5173)"] -->|"/api/* + session cookie + CSRF"| API["FastAPI Backend (:8000)"]
    API --> Routers["Routers: auth, dashboard, trending, repositories, intelligence, trends, ideas, collections, digests, billing, settings"]
    Routers --> Services["Services: auth, security, billing, repo_store, github_client, viral_score, discovery, intelligence, trend_detector, idea_generator, digest_generator, scheduler"]
    Services --> DB[("SQLite (WAL)")]
    Services -.->|"HTTPS read-only (TTL cached)"| GH["GitHub REST API / GitLab / Codeberg / Gitea / Bitbucket"]
    Services -.->|"Optional local LLM"| OL["Ollama (:11434)"]
    Services -.->|"Signed webhooks + optional provider API"| PAY["Stripe / Lemon Squeezy"]
```

## Storage Schema (SQLite)

WAL mode, `busy_timeout = 5000`, `synchronous = NORMAL`, and `PRAGMA foreign_keys = ON` are applied on
every connection. Versioned migrations (`schema_migrations`, v1–v4) transform legacy multi-workspace
databases in place with a pre-migration backup, and roll back atomically on failure.

| Table | Purpose |
|---|---|
| `repositories` | Latest normalized metadata per repository (indexed on language, stars, created/pushed). |
| `repo_snapshots` | Time-series `(stars, forks, open_issues, watchers)` with 60 s dedup and `(repo_id, recorded_at DESC, id DESC)` index. |
| `repo_analyses` | Cached JSON intelligence reports for offline browsing. |
| `collections` / `collection_items` | Saved repositories, notes, comparison views. Collection names are globally unique. |
| `sync_logs` | Audit trail of syncs, cache hits, and rate-limit/network errors. |
| `digests` | Saved weekly digests. |
| `discovery_cache` | TTL cache for repository URL detection/resolution. |
| `users` | Local owner account (single-row by design; admins may add rows only via DB, no public signup). |
| `sessions` | HMAC-SHA256 hashes of opaque `srs_…` session tokens, expiry, revocation timestamp. |
| `app_meta` | Persistent generated auth pepper (`auth_secret`), scheduler lease keys. |
| `license_state` | Single-row local Free/Pro license (`plan`, `status`, provider identifiers, period dates, `last_event_at`). |
| `billing_events` | Webhook ledger: unique `(provider, event_id)`, `processing/processed/failed/ignored`, attempts, last error. |

## Migrations

- **v1** baseline schema.
- **v2** consolidates legacy multi-workspace tables (`collections`, `digests`, `users`,
  `workspace_billing`) into single-user tables, de-duplicating collection names, preserving rows, and
  choosing the best legacy entitlement as the local license. A `*.pre-v2-*.bak` backup is written first.
- **v3** adds sessions, `app_meta`, lockout columns, and the billing event ledger.
- **v4** adds query-path indexes.

`PRAGMA quick_check` and `PRAGMA foreign_key_check` run after migrations.

## Authentication & Request Security

- Default `AUTH_REQUIRED=true`. First run exposes a one-time `POST /api/auth/setup` that creates the
  owner (scrypt password hash). There is no public registration endpoint.
- Login returns an opaque `srs_…` bearer token (also accepted for CLI use) and sets
  `reporadar_session` (HttpOnly, SameSite=Strict, Secure on HTTPS) + `reporadar_csrf` cookies.
- Cookie-authenticated mutations require both the `X-CSRF-Token` header matching the CSRF cookie and
  an allowed `Origin`/`Referer`. The frontend never stores tokens in `localStorage`.
- DB-backed lockout after `MAX_FAILED_LOGINS`; changing the password revokes all other sessions.
- Before routing, every request must target a known `Host` (loopback, an IP address, `ALLOWED_HOSTS`,
  or the hosts of `CORS_ORIGINS` / `PUBLIC_APP_URL`), and every mutation with a foreign
  `Origin`/`Referer` is refused, in both authentication modes. Webhooks and `/api/health` are exempt.
- The SPA shows the setup/login screen instead of the pages until a session exists, and returns to it
  when any protected endpoint answers `401`. An upstream GitHub `401` is reported as `502`, so a bad
  `GITHUB_TOKEN` is never mistaken for an expired session.
- `TRUSTED_PROXIES` controls whether `X-Real-IP`/`X-Forwarded-For` are honoured for rate limits.
- Sliding-window rate limiters guard login/setup, sync, external search/discovery, digests, and ideas.
- Secrets live only in environment/`backend/.env`; `SettingsStatus` never exposes them.

## Billing & Licensing

- Plans are `free` and `pro` only. Feature flags and limits are truthful to what the code enforces.
- `ENFORCE_PLANS=false` (default local install) unlocks everything. With `ENFORCE_PLANS=true`, the
  local license gates Pro features/limits.
- License state changes only through signed, verified provider webhooks (Stripe or Lemon Squeezy);
  there is no in-app simulation endpoint.
- Webhook handling is transactional: claim event (`processing`) → apply state + mark `processed` →
  commit, or mark `failed` and return 500 for provider retry. Duplicate events are idempotent;
  strictly older events are ignored via `last_event_at`; full refunds revoke entitlement. An event
  still being processed answers `409`, so the provider retries instead of dropping it.
- Events about another product, customer or subscription of the same provider account never change
  the license. Stripe payloads are read in both the pre- and post-`2025-03-31` shapes.
- Checkout and portal sessions are created server-side via provider REST APIs (or static configured
  links). Missing/unsafe provider responses fail closed.

## Viral Score (0–100)

Measures observable momentum only — **not** code quality:

| Signal | Weight | Method |
|---|---|---|
| Star growth | 35% | Stars per day, `min(35, 4 × ln(1 + rate))` |
| Fork progression | 20% | Forks per day, `min(20, 3 × ln(1 + rate))` |
| Dev activity | 20% | Recency of `pushed_at` |
| Community signals | 15% | Open issues and pull requests, `min(15, 2.5 × ln(1 + count))` |
| Growth for its size | 10% | New stars per day as a percentage of the repository's stars (at least 500), `min(10, 2 × ln(1 + percent))` |

GitHub's `watchers_count` is a copy of the star count, so it is not an input. The number of syncs
beyond the two needed to measure growth does not enter the score either.

Rates are measured between the oldest and newest snapshots once they are at least 24 h apart.
Before that the score is flagged *provisional* and uses the average since the repository was created,
on the same scale: two syncs a few minutes apart never read as "no growth".

## Performance Decisions

- Compact SQL snapshot stats (`_batch_snapshot_stats`) for Viral Score instead of loading all rows.
- SQL-side filtering/sorting where possible; snapshots fetched only for the current page.
- Indexed baseline lookup for star timelines.
- Single-transaction batch upserts during sync; cross-process scheduler lease in `app_meta`.
- `VACUUM` is available only via explicit admin `POST /api/settings/maintenance/compact`.
- Lazy-loaded React route chunks; optional local LLM disabled unless requested.

## Operations

- **Backup/restore (local CLI only):** `python scripts/backup_db.py`, `python scripts/restore_db.py <backup-file> --confirm`.
- **Data export (HTTP):** admin-only `GET /api/settings/export` (JSON; excludes users, sessions,
  `app_meta`, license, billing events).
- **Docker:** loopback-only published port, non-root, read-only root filesystems, `cap_drop: ALL`,
  `no-new-privileges`, explicit internal network and trusted proxy CIDR.
