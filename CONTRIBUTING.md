# Contributing to REPORADAR

Thank you for your interest in contributing! Whether you are fixing a bug, improving documentation, or proposing a new intelligence analyzer, your help is welcome.

## Guiding Principles

1. **Local-first by default** — No mandatory paid APIs or cloud lock-in (`ENFORCE_PLANS=false` keeps everything unlocked locally).
2. **Read-only safety** — Never clone or execute untrusted code from external GitHub repositories.
3. **Modest-hardware efficiency** — Keep RAM, CPU, and bundle sizes lean (target: Intel i7-8650U, 8 GB RAM, integrated graphics).
4. **Honest data** — Never fabricate metrics or claim code was executed when only static metadata was inspected.

## Local Development Setup

### Prerequisites
- Python 3.11+ (tested on 3.12)
- Node.js 20+ LTS (tested on 20 & 26)
- Git

### Backend
```powershell
cd backend
py -3 -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
copy ..\.env.example .env
python -m uvicorn app.main:app --reload --port 8000
```

### Frontend
```powershell
cd frontend
npm ci
npm run dev
```

## Running Tests & Checks

Before opening a Pull Request, run the same checks as CI:

```powershell
# Backend
cd backend
python -m compileall -q app tests
pytest -v

# Frontend
cd ..\frontend
npm test
npm run build
```

## Pull Request Guidelines

1. Fork the repository and create a branch from `main` (e.g., `feat/export-pdf`, `fix/snapshot-dedupe`).
2. Follow [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:`, `test:`, `chore:`).
3. Keep changes focused and add/update automated tests for behavior changes.
4. Do not commit `.env`, SQLite `.db` files, `node_modules/`, or `.venv/`.
5. Complete the Pull Request template checklist.

## Code of Conduct

Participation is governed by [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
