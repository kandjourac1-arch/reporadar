<div align="center">

# REPORADAR

**GitHub trend intelligence that runs on your own machine**

*Discover trends. Understand technology. Create the future.*

[![CI](https://github.com/kandjourac1-arch/reporadar/actions/workflows/ci.yml/badge.svg)](https://github.com/kandjourac1-arch/reporadar/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-6366F1.svg)](LICENSE)
[![Python 3.11+](https://img.shields.io/badge/Python-3.11%2B-3776AB?logo=python&logoColor=white)](https://www.python.org/)
[![React 19](https://img.shields.io/badge/React-19-06B6D4?logo=react&logoColor=white)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-Strict-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Local-First](https://img.shields.io/badge/Mode-Local--First%20%7C%20Offline-22C55E)](docs/ARCHITECTURE.md)

<img src="docs/screenshots/demo.gif" alt="REPORADAR demo: dashboard, Trending Radar, a repository report with its Viral Score breakdown, and Trend Detector" width="900">

</div>

---

**REPORADAR** is a free, open-source, local-first, **single-user** app for following what is moving on GitHub, built to run on modest laptops (tested target: **Intel i7-8650U, 8 GB RAM, integrated graphics**). No paid API, no cloud account, no paywall, and external repositories are only ever read.

- **Transparent momentum score** — built from dated snapshots in SQLite, with every criterion explained. It measures momentum, never code quality.
- **Offline-first and rate-limit friendly** — TTL caching, saved reports and instant local search keep it useful on a slow or missing network.
- **Strictly read-only** — reads GitHub metadata, READMEs and root dependency manifests. It never clones or executes third-party code.
- **Optional local AI** — everything works without it. Connect a local [Ollama](https://ollama.com/) for AI summaries and ideas.

## Quick start

You need [Python 3.11+](https://www.python.org/downloads/) (on Windows, check *Add python.exe to PATH*) and [Node.js 22.12+](https://nodejs.org/).

```bash
git clone https://github.com/kandjourac1-arch/reporadar.git
cd reporadar
```

No Git? Use **Code → Download ZIP** on GitHub and extract it.

### Windows

Double-click **`start-reporadar.bat`**. It installs missing dependencies on the first run, creates `backend\.env`, starts both services and opens **http://127.0.0.1:5173**. Keep the two REPORADAR terminal windows open; closing them stops the app.

On the first visit, create your local owner account (email and a password of at least 10 characters), then press **Sync GitHub Trends**.

> If `python` opens the Microsoft Store, disable that alias under **Settings → Apps → Advanced app settings → App execution aliases**. `start-backend.bat` also looks for a real Python 3.11+ on its own.

### macOS, Linux or manual setup

```bash
# 1. Backend
cd backend
python3 -m venv .venv
source .venv/bin/activate          # Windows: .\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
cp .env.example .env               # optional; the defaults are safe
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000

# 2. Frontend, in a second terminal
cd frontend
npm ci
npm run dev
```

The API listens on **http://127.0.0.1:8000** (Swagger at `/docs`), the interface on **http://127.0.0.1:5173**.

### Docker Compose

With the ready-made images (amd64 and arm64), you only need one file:

```bash
curl -O https://raw.githubusercontent.com/kandjourac1-arch/reporadar/main/docker-compose.yml
docker compose pull
docker compose up -d --no-build
```

To build the images yourself, from a clone of the repository:

```bash
cp .env.example .env               # optional
docker compose up --build
```

The interface is served on **http://127.0.0.1:8080**, on loopback only, with SQLite stored in the `reporadar_data` volume. Containers run as non-root with read-only filesystems, `cap_drop: ALL` and `no-new-privileges`. Behind your own TLS reverse proxy, adjust `TRUSTED_PROXIES` and `PUBLIC_APP_URL` / `CORS_ORIGINS`.

> **Tip:** without a token, GitHub allows 60 requests per hour. A `GITHUB_TOKEN` in your `.env` raises that to 5,000.

## Screenshots

**Dashboard** — tracked repositories, languages and emerging trends at a glance.

<img src="docs/screenshots/dashboard.png" alt="REPORADAR dashboard: tracked repositories, top languages, stars versus forks and emerging trends" width="900">

**Trending Radar** — the repositories you track, with their score, plus search across other platforms.

<img src="docs/screenshots/trending.png" alt="Trending Radar showing repository cards with stars, forks, language and Viral Score" width="900">

**Repository Intelligence** — a static report with the score broken down criterion by criterion.

<img src="docs/screenshots/intelligence.png" alt="Repository Intelligence report for fastapi/fastapi with its Viral Score breakdown and language chart" width="900">

A score stays marked *Provisional* until there are two snapshots at least 24 hours apart.

## Features

| Module | What it does |
|---|---|
| **Dashboard** | Tracked repositories, new in 24 h, saved reports, collections, top languages, star timeline, emerging trends and top projects by Viral Score. |
| **Trending Radar** | Sync and filter GitHub repositories by period, language, category, stars and forks. Ranked multi-word search with `language:`, `topic:`, `owner:`, `stars:` and `forks:` qualifiers. Sort by stars, score, forks or update date. |
| **Platform search** | One search across GitHub, GitLab, Codeberg and Gitea (Bitbucket with a workspace). Paste a repository URL, SSH remote or `provider:owner/repo` to open it. |
| **Viral Score (0–100)** | Star growth (35%), fork progression (20%), development activity (20%), community signals (15%) and growth for its size (10%), each explained. |
| **Repository Intelligence** | 8-section static report, language chart, root files, dependencies (`package.json`, `requirements.txt`, `pyproject.toml`, `Cargo.toml`, `go.mod`), growth chart, saved offline reports, Markdown and JSON export. |
| **Trend Detector** | Keyword clusters across tracked repositories, with star totals, average score, top languages and examples. |
| **Idea Generator** | Project briefs (audience, features, MVP, roadmap) from selected repositories. A local Ollama model proposes ideas; without it, templates are filled from repository data. |
| **Collections** | Groups of repositories with notes, a comparison table and chart, and Markdown, JSON or CSV export. |
| **Digest Studio** | Newsletter drafts as Markdown, HTML, X thread and LinkedIn post. Optional background auto-sync. |
| **Settings & account** | Storage statistics, sync logs, data export, snapshot purge and database compaction. One local owner account with login lockout. |

## Architecture

```mermaid
flowchart LR
    UI["React + TS + Tailwind (Vite :5173)"] -->|"/api/*"| API["FastAPI (:8000)"]
    API --> DB[("SQLite (WAL)")]
    API -.->|"TTL cached, read-only"| GH["GitHub REST API"]
    API -.->|"Optional"| OL["Ollama (:11434)"]
```

The full diagram, storage schema, score formula and performance decisions are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Configuration

All variables are optional, and an empty value (`KEY=`) means "use the default". Lists accept JSON or commas. Secrets stay in the backend and are never sent to the interface. Edit `backend/.env` for a local run, or `.env` at the root for Docker.

| Variable | Default | Description |
|---|---|---|
| `AUTH_REQUIRED` | `true` | Owner setup and login. Set `false` only on a trusted, isolated machine. |
| `AUTH_SECRET` | *(empty)* | Optional pepper (32 characters or more). Empty: a strong one is generated and stored in SQLite. |
| `AUTH_TOKEN_TTL_HOURS` | `72` | Session lifetime (1–720). |
| `MAX_FAILED_LOGINS` / `LOGIN_LOCKOUT_MINUTES` | `5` / `15` | Login lockout thresholds. |
| `TRUSTED_PROXIES` | `["127.0.0.1","::1"]` | Peers allowed to set `X-Forwarded-For` / `X-Real-IP`. |
| `CORS_ORIGINS` / `PUBLIC_APP_URL` | `http://localhost:5173` | Origins and public URL of the interface. |
| `ALLOWED_HOSTS` | *(empty)* | Extra host names to accept, e.g. `my-pc.local`. Loopback, IP addresses and the hosts of the two settings above are always accepted; others get HTTP 400 (DNS-rebinding protection). |
| `ENABLE_DOCS` | `true` | Serve `/docs` and `/redoc`. |
| `GITHUB_TOKEN` | *(empty)* | Raises the GitHub rate limit from 60 to 5,000 requests per hour. |
| `OLLAMA_URL` | `http://localhost:11434` | Local Ollama endpoint (HTTPS required unless it is loopback). |
| `OLLAMA_MODEL` | `llama3.2` | Ollama model name. |
| `CACHE_TTL_SECONDS` | `900` | How long a sync is cached. |
| `AUTO_SYNC_ENABLED` | `false` | Background auto-sync. |

The complete annotated lists are in [`.env.example`](.env.example) (Docker) and [`backend/.env.example`](backend/.env.example) (local).

## Backup, restore and export

```bash
# Online SQLite backup with an integrity check
python scripts/backup_db.py
# Restore: stop the backend first; a safety backup is taken before overwriting
python scripts/restore_db.py <backup-file> --confirm
```

**Settings → Export data (JSON)** downloads repositories, snapshots, reports, collections and digests, without users, sessions or secrets.

## Tests and CI

```bash
# Backend
cd backend
python -m compileall -q app tests
pytest -v

# Frontend
cd frontend
npm test
npm run build
```

[GitHub Actions](.github/workflows/ci.yml) runs these checks on pushes and pull requests to `main`.

## Contributing and security

Contributions are welcome: read [CONTRIBUTING.md](CONTRIBUTING.md) and the [code of conduct](CODE_OF_CONDUCT.md). To report a vulnerability, follow [SECURITY.md](SECURITY.md).

## Roadmap

Want to help? Start with a [good first issue](https://github.com/kandjourac1-arch/reporadar/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22).

- [ ] `@testing-library/react` component render tests for pages and `ErrorBoundary`
- [ ] Custom user-defined Trend Detector keyword rules
- [ ] Optional multi-branch / monorepo manifest detection in Repository Intelligence

## License

MIT — see [LICENSE](LICENSE).
