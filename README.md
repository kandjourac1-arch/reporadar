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

**REPORADAR** is a free, open-source, local-first GitHub intelligence workspace built to run smoothly on modest laptops (tested target: **Intel i7-8650U, 8 GB RAM, integrated graphics**). No mandatory paid APIs, no cloud lock-in, and read-only safety for external repositories.

## Why REPORADAR?

- **Transparent momentum scoring** — Tracks real growth across dated SQLite snapshots and clearly flags provisional scores (`< 2` snapshots). Never confuses popularity with code quality.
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
| **Viral Score (0–100)** | Weighted scoring: Star Growth (35%), Fork Progression (20%), Dev Activity (20%), Community Signals (15%), Consistency (10%) with per-criterion explanations and visual breakdown bars. |
| **Repository Intelligence** | 8-section static report, language chart, root file list, dependency detection (`package.json`, `requirements.txt`, `pyproject.toml`, `Cargo.toml`, `go.mod`), snapshot growth chart, saved offline report list, MD/JSON exports, and optional Ollama summary. |
| **Trend Detector** | Word-boundary keyword clustering across tracked repositories with star totals, average Viral Score, top languages, and clickable samples. |
| **Idea Generator** | Synthesizes original software concepts (problem, audience, differentiation, architecture, MVP, roadmap) from selected repos, with optional Ollama generation and MD/JSON exports. |
| **Collections** | CRUD collections, notes (upsert), comparison table, side-by-side Viral Score Recharts bar chart, and **Markdown / JSON / CSV** exports (formula-injection hardened). |
| **Digests & Scheduler** | Built-in digest generation and optional background auto-sync scheduler. |
| **Open-Core Billing (Optional)** | Disabled by default (`ENFORCE_PLANS=false` keeps all features unlocked locally). Supports optional Stripe / Lemon Squeezy webhook integration for hosted deployments. |
| **Settings & Maintenance** | Storage stats, sync logs, optional Ollama check, **WAL-safe SQLite backup download**, and snapshot retention/purge (`VACUUM`). |
| **Account (Optional SaaS)** | Local profile by default; optional multi-user email/password auth when `AUTH_REQUIRED=true`. |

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

The launcher starts both services, installs missing dependencies on the first run, creates `backend\.env` from `.env.example`, and opens **http://127.0.0.1:5173** automatically. Keep the two REPORADAR terminal windows open while using the application. Close them to stop the application.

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
cp ../.env.example .env
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000

# 2. Frontend (new terminal)
cd frontend
npm ci
npm run dev
```

### Docker Compose (Self-Hosted / Cloud)
```bash
docker compose up --build
```
The UI will be served on **http://localhost:8080** with persistent SQLite storage in the `reporadar_data` volume.

## Configuration (`backend/.env`)

All variables are optional. Secrets remain strictly backend-side and are never exposed in the frontend.

| Variable | Default | Description |
|---|---|---|
| `GITHUB_TOKEN` | *(empty)* | Raises GitHub API rate limit from 60 to 5,000 req/hr. |
| `OLLAMA_URL` | `http://localhost:11434` | Optional local Ollama endpoint. |
| `OLLAMA_MODEL` | `llama3.2` | Default Ollama model name. |
| `CACHE_TTL_SECONDS` | `900` | Sync cache TTL (seconds) to preserve rate limits. |
| `ENFORCE_PLANS` | `false` | Keeps all features unlocked locally. Set `true` only for hosted SaaS deployments. |
| `BILLING_PROVIDER` | `none` | Optional: `none` \| `stripe` \| `lemon_squeezy`. |
| `AUTH_REQUIRED` | `false` | Enable multi-user auth for hosted deployments. Override `AUTH_SECRET` with a strong random value. |
| `AUTO_SYNC_ENABLED` | `false` | Optional background auto-sync scheduler (off by default to save RAM). |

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
- [ ] Snapshot CSV export and DB restore helper from UI
- [ ] Custom user-defined Trend Detector keyword rules
- [ ] Optional multi-branch / monorepo manifest detection in Repository Intelligence

## License

For optional funding and managed-hosting ideas, see [Monetization](docs/MONETIZATION.md).

MIT — see [LICENSE](LICENSE).
