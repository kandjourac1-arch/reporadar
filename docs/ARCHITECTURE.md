# Architecture Overview

REPORADAR is designed as a lightweight, **local-first** modular monolith optimized for modest hardware (Intel i7-8650U, 8 GB RAM, integrated graphics, SSD).

## System Diagram

```mermaid
flowchart LR
    UI["React + TypeScript SPA (Vite :5173)"] -->|"/api/* proxy"| API["FastAPI Backend (:8000)"]
    API --> Routers["Routers (dashboard, trending, intelligence, trends, ideas, collections, digests, auth, billing, settings)"]
    Routers --> Services["Services (github_client, repo_store, viral_score, intelligence, trend_detector, idea_generator, digest_generator, scheduler)"]
    Services --> DB[("SQLite (WAL mode)")]
    Services -.->|"HTTPS read-only (TTL cached)"| GH["GitHub REST API"]
    Services -.->|"Optional local LLM"| OL["Ollama (:11434)"]
```

## Storage Schema (SQLite)

WAL mode and `busy_timeout = 5000` keep concurrent reads/writes responsive with minimal memory overhead. Core tables:

- `repositories` — Latest normalized metadata per GitHub repository (indexed on `language`, `stars DESC`, `pushed_at DESC`).
- `repo_snapshots` — Time-series snapshots (`stars`, `forks`, `open_issues`, `watchers`, `recorded_at`). Identical snapshots within 60 s are deduplicated; retention/purge runs via `POST /api/settings/maintenance/purge-snapshots` with `VACUUM`.
- `repo_analyses` — Cached JSON intelligence reports for full offline browsing.
- `collections` / `collection_items` — Saved repositories, notes, and comparison views (`ON DELETE CASCADE`).
- `sync_logs` — Audit trail of GitHub sync queries, cache hits/misses, and rate-limit or network errors.

## Viral Score (0–100)

The Viral Score measures observable momentum and activity signals only — **not** code quality:

| Signal | Weight | Method |
|---|---|---|
| Star growth | 35% | Measured delta across snapshots (or provisional stars/day since creation when `< 2` snapshots) |
| Fork progression | 20% | Measured fork delta across snapshots (or provisional fork/star ratio) |
| Dev activity | 20% | Recency of `pushed_at` |
| Community signals | 15% | Log-scaled `open_issues` and `watchers` |
| Consistency | 10% | Number of historical snapshots recorded |

Repositories with fewer than 2 snapshots are explicitly flagged with `is_provisional: true`.

## Security & Read-Only Invariants

- **Never executes external code**: Repository Intelligence reads public GitHub REST metadata, READMEs, and root manifests (`package.json`, `requirements.txt`, `pyproject.toml`, `Cargo.toml`, `go.mod` via stdlib `tomllib`).
- **Backend-only secrets**: Tokens and optional webhook secrets live strictly in `backend/.env` and are excluded from `/api/settings/status`.
- **Safe exports & links**: CSV exports neutralize formula-injection prefixes; UI links restrict protocols to `http:` / `https:`.
- **Graceful offline mode**: Cached repositories, analyses, collections, and sync logs remain accessible without Internet access.

## Performance Decisions

- Lazy-loaded React route chunks (`React.lazy` + `Suspense` wrapped in `ErrorBoundary`).
- Vendor chunk separation in Vite (`charts`, `icons`).
- Batched SQLite snapshot queries (`_batch_snapshots`, `get_repositories_by_ids`) to eliminate N+1 queries.
- `CACHE_TTL_SECONDS` (default 15 min) to stay well within GitHub's unauthenticated 60 req/hr limit.
- Optional background scheduler disabled unless enabled in config; no mandatory local LLM loaded in RAM.
