<div align="center">

# REPORADAR

**GitHub Trend Intelligence Platform**

*Discover trends. Understand technology. Create the future.*

[![License: MIT](https://img.shields.io/badge/License-MIT-6366F1.svg)](LICENSE)
[![Python 3.12](https://img.shields.io/badge/Python-3.11%2B-3776AB?logo=python&logoColor=white)](https://www.python.org/)
[![React 18](https://img.shields.io/badge/React-18-06B6D4?logo=react&logoColor=white)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-Strict-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Local-First](https://img.shields.io/badge/Mode-Local--First%20%7C%20Offline-22C55E)](docs/ARCHITECTURE.md)

</div>

---

**REPORADAR** is a free, open-source, local-first, **single-user** GitHub intelligence app built to run smoothly on modest laptops (tested target: **Intel i7-8650U, 8 GB RAM, integrated graphics**). No mandatory paid APIs, no cloud lock-in, no multi-tenant workspace layer, and read-only safety for external repositories. A one-time local owner account protects the instance (HttpOnly session cookie + CSRF protection).

## Why REPORADAR?

- **Transparent momentum scoring** — Tracks real growth across dated SQLite snapshots and clearly flags provisional scores (less than 24 h of history). Never confuses popularity with code quality.
- **Offline-first & rate-limit friendly** — TTL caching (`CACHE_TTL_SECONDS`), saved analysis reports, local WAL-mode SQLite, and instant local search keep you productive on slow or disconnected networks.
- **Strictly read-only** — Analyzes GitHub metadata, READMEs, and root dependency manifests statically. Never clones or executes untrusted code.
- **Optional local AI** — Works 100% deterministically out of the box. Connect a local [Ollama](https://ollama.com/) instance anytime for AI-enriched summaries and ideas.

## Architecture

```mermaid
flowchart LR
    UI["React + TS + Tailwind (Vite :5173)"] -->|"/api/*"| API["FastAPI (:8000)"]
    API --> DB[("SQLite (WAL)")]
    API -.->|"TTL cached read-only"| GH["GitHub REST API"]
    API -.->|"Optional"| OL["Ollama (:11434)"]
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the full diagram, schema, Viral Score formula, and performance decisions.

## Modules

| Module | What it does |
|---|---|
| **Dashboard** | Tracked repos, new in 24h (`first_seen`), analyzed reports, collections, top languages, snapshot star timeline, emerging trends, and top Viral Score projects. |
| **Trending Radar** | Sync & filter GitHub repos by period (`day`, `week`, `month`), language (autocomplete), category, min stars/forks, relevance-ranked multi-token search with qualifiers (`language:`, `topic:`, `owner:`, `stars:`, `forks:`), and global sort (`stars`, `viral`, `forks`, `updated`) with pagination. |
| **Platform search** | Unified **All platforms** search across GitHub, GitLab, Codeberg and Gitea (plus Bitbucket with a workspace), or per-platform discovery. Paste any repository URL, SSH remote or `provider:owner/repo` shorthand to auto-detect and resolve it. Results link to their original platform and are cached locally. |
| **Viral Score (0–100)** | Weighted scoring: Star Growth (35%), Fork Progression (20%), Dev Activity (20%), Community Signals (15%), Growth for its Size (10%) with per-criterion explanations and visual breakdown bars. |
| **Repository Intelligence** | 8-section static report, language chart, root file list, dependency detection (`package.json`, `requirements.txt`, `pyproject.toml`, `Cargo.toml`, `go.mod`), snapshot growth chart, saved offline report list, MD/JSON exports, and optional Ollama summary. |
| **Trend Detector** | Word-boundary keyword clustering across tracked repositories with star totals, average Viral Score, top languages, and clickable samples. |
| **Idea Generator** | Project briefs (audience, features, MVP, roadmap) from selected repos: a local Ollama model proposes ideas; without it, templates are filled from repository data, with MD/JSON exports. |
| **Collections** | CRUD collections, notes (upsert), comparison table, side-by-side Viral Score Recharts bar chart, and **Markdown / JSON / CSV** exports (formula-injection hardened). |
| **Digests & Scheduler** | Built-in digest generation and optional background auto-sync scheduler. |
| **Plans & License (Optional)** | Disabled by default (`ENFORCE_PLANS=false` keeps all features unlocked locally). Free/Pro local license stored in SQLite, updated only through verified Stripe / Lemon Squeezy webhooks; checkout and billing portal via provider API or static links. |
| **Settings & Maintenance** | Storage stats, sync logs, optional Ollama check (admin), portable **JSON data export** (no secrets), snapshot retention/purge (confirmed), and explicit SQLite **compact** (`VACUUM`) action. Full DB backup/restore runs locally via `scripts/backup_db.py` / `restore_db.py`. |
| **Account (Single Owner)** | One-time owner setup (`/api/auth/setup`), login/logout, change password; scrypt hashing, HttpOnly cookies, CSRF double-submit, login lockout. Set `AUTH_REQUIRED=false` only on an isolated machine to disable login. |

## Quick Start (Windows 11)

### Prerequisites
- **Python 3.11+** — https://www.python.org/downloads/ *(check "Add python.exe to PATH")*
- **Node.js 20+ LTS** — https://nodejs.org/
- **Git** — https://git-scm.com/ *(optional when using GitHub's ZIP download)*

> Tip: If `python` opens the Microsoft Store, disable the stub under **Settings → Apps → Advanced app settings → App execution aliases** or use `start-backend.bat`, which locates real Python 3.11+ automatically.

### Launch for non-technical users

1. Download the repository from GitHub with **Code → Download ZIP**, then extract the ZIP.
2. Install Python and Node.js from the links above (only needed once). Install Git too if you plan to clone or update the repository from a terminal.
3. Double-click **`start-reporadar.bat`** at the root of the extracted folder.

The launcher starts both services, installs missing dependencies on the first run, creates `backend\.env` from `backend\.env.example` if absent, and opens **http://127.0.0.1:5173** automatically. On the first visit, create your local owner account (email + password ≥ 10 characters). Keep the two REPORADAR terminal windows open while using the application. Close them to stop the application.

If the browser does not open, go to **http://127.0.0.1:5173** manually. The API is available at **http://127.0.0.1:8000** and its optional Swagger page at **http://127.0.0.1:8000/docs**.

### Use the project from GitHub

Without a terminal, open the repository on GitHub, select **Code → Download ZIP**, extract it, and double-click `start-reporadar.bat`.

With GitHub Desktop: select **Code → Open with GitHub Desktop**, clone the repository, choose **Repository → Show in Explorer**, then double-click `start-reporadar.bat`.

With Git installed, run:

```bash
git clone https://github.com/<OWNER>/<REPOSITORY>.git
cd <REPOSITORY>
```

Then, on Windows, double-click `start-reporadar.bat`. To publish your local changes back to your GitHub fork:

```bash
git add .
git commit -m "Describe the change"
git push origin main
```

> Replace `<OWNER>/<REPOSITORY>` with the repository address shown in GitHub. Do not commit `backend/.env`, `backend/.venv`, `frontend/node_modules`, or SQLite database files.

### Advanced: launch the two services separately

If you prefer separate control, run **`start-backend.bat`** first, then **`start-frontend.bat`**. The two scripts remain available for development and troubleshooting.

### Manual Setup (Windows / macOS / Linux)

```bash
# 1. Backend
cd backend
python -m venv .venv
# Windows: .\.venv\Scripts\Activate.ps1   |   macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env   # optional; defaults are safe (AUTH_REQUIRED=true)
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000

# 2. Frontend (new terminal)
cd frontend
npm ci
npm run dev
```

### Docker Compose (local, loopback-only)
```bash
cp .env.example .env   # optional; AUTH_REQUIRED defaults to true
docker compose up --build
```
The UI is served on **http://127.0.0.1:8080** (published on loopback only; the backend is not exposed directly) with persistent SQLite storage in the `reporadar_data` volume. Both containers run non-root with read-only root filesystems, `cap_drop: ALL` and `no-new-privileges`. If you put your own TLS reverse proxy in front, adjust `TRUSTED_PROXIES` and `PUBLIC_APP_URL`/`CORS_ORIGINS` accordingly.

### Backup, restore & export

```bash
# Full SQLite online backup + integrity check (local CLI only, mode 0600)
python scripts/backup_db.py
# Restore (requires explicit confirmation; a safety backup is taken first)
# Stop the backend first.
python scripts/restore_db.py <backup-file> --confirm
```
Admins can also download a portable JSON export (repositories, snapshots, analyses, collections, digests — **no** users, sessions, secrets or license rows) from **Settings → Export data (JSON)**.

## Configuration (`backend/.env`)

All variables are optional, and an empty value (`KEY=`) means "use the default". Lists accept JSON or commas. Secrets remain strictly backend-side and are never exposed in the frontend.

| Variable | Default | Description |
|---|---|---|
| `AUTH_REQUIRED` | `true` | One-time owner setup + login. Set `false` only for a trusted isolated local machine (no login). |
| `AUTH_SECRET` | *(empty)* | Optional pepper (≥ 32 chars). Empty = auto-generated strong secret persisted in SQLite (`app_meta`); explicit weak/short values are rejected at startup. |
| `AUTH_TOKEN_TTL_HOURS` | `72` | Session lifetime (1–720). |
| `MAX_FAILED_LOGINS` / `LOGIN_LOCKOUT_MINUTES` | `5` / `15` | DB-backed login lockout thresholds. |
| `TRUSTED_PROXIES` | `["127.0.0.1","::1"]` | Peers allowed to supply `X-Forwarded-For` / `X-Real-IP`. |
| `CORS_ORIGINS` / `PUBLIC_APP_URL` | `http://localhost:5173` | Frontend origin(s) and base URL used for checkout return links. |
| `ALLOWED_HOSTS` | *(empty)* | Extra host names to accept (e.g. `my-pc.local`). Loopback, IP addresses and the hosts of `CORS_ORIGINS` / `PUBLIC_APP_URL` are always accepted; others get HTTP 400 (DNS-rebinding protection). |
| `ENABLE_DOCS` | `true` | Interactive `/docs` and `/redoc`; set `false` to hide them. |
| `GITHUB_TOKEN` | *(empty)* | Raises GitHub API rate limit from 60 to 5,000 req/hr. |
| `OLLAMA_URL` | `http://localhost:11434` | Optional local Ollama endpoint (HTTPS required unless localhost/loopback). |
| `OLLAMA_MODEL` | `llama3.2` | Default Ollama model name. |
| `CACHE_TTL_SECONDS` | `900` | Sync cache TTL (seconds) to preserve rate limits. |
| `ENFORCE_PLANS` | `false` | Keeps all features unlocked locally. Set `true` to apply Free/Pro local license limits. |
| `BILLING_PROVIDER` | `none` | Optional: `none` \| `stripe` \| `lemon_squeezy`. |
| `STRIPE_WEBHOOK_SECRET`, `STRIPE_SECRET_KEY`, `STRIPE_PRICE_PRO` | *(empty)* | Stripe webhook verification, Checkout/Portal API, and Pro price mapping. |
| `LEMON_SQUEEZY_WEBHOOK_SECRET`, `LEMON_SQUEEZY_VARIANT_PRO`, `LEMON_SQUEEZY_STORE_SLUG` | *(empty)* | Lemon Squeezy webhook verification and hosted checkout link. |
| `CHECKOUT_URL_PRO`, `BILLING_PORTAL_URL` | *(empty)* | Optional static hosted links when no provider API key is configured. |
| `AUTO_SYNC_ENABLED` | `false` | Optional background auto-sync scheduler (off by default to save RAM). |

See `.env.example` (repo root, Docker) and `backend/.env.example` (local dev) for the complete annotated list.

## Testing & CI

```bash
# Backend (pytest)
cd backend
python -m compileall -q app tests
pytest -v

# Frontend (vitest + strict TypeScript + Vite build)
cd frontend
npm test
npm run build
```

GitHub Actions (`.github/workflows/ci.yml`) runs these checks automatically on pushes and pull requests to `main`.

## Security

Read [SECURITY.md](SECURITY.md) for our vulnerability reporting process and read-only safety invariants.

## Contributing

Contributions are welcome! Please read [CONTRIBUTING.md](CONTRIBUTING.md) and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

## Roadmap

- [ ] `@testing-library/react` component render tests for pages and `ErrorBoundary`
- [ ] Custom user-defined Trend Detector keyword rules
- [ ] Optional multi-branch / monorepo manifest detection in Repository Intelligence
- [ ] Live Stripe / Lemon Squeezy sandbox verification (requires real test accounts)

## License

For optional funding and managed-hosting ideas, see [Monetization](docs/MONETIZATION.md).

MIT — see [LICENSE](LICENSE).
