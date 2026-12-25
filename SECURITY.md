# Security Policy

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities.

Instead, report security issues privately using **GitHub Security Advisories** ("Report a vulnerability" under the **Security** tab of this repository) or contact the maintainers privately. Include:
- A concise description of the vulnerability and its impact.
- Steps to reproduce or a minimal proof of concept.
- Affected files, endpoints, or configuration flags.

We aim to acknowledge reports within 72 hours and coordinate a fix before public disclosure.

## Security Design Invariants

REPORADAR enforces the following principles:

1. **Read-only analysis of external repositories** — Repository Intelligence reads public metadata, README text, and root manifests (`package.json`, `requirements.txt`, `pyproject.toml`, `Cargo.toml`, `go.mod`) via the GitHub REST API. It **never** clones or executes untrusted code from third-party repositories.
2. **Backend-only secrets** — `GITHUB_TOKEN`, `AUTH_SECRET`, `STRIPE_WEBHOOK_SECRET`, and `LEMON_SQUEEZY_WEBHOOK_SECRET` stay strictly inside `backend/.env` and are never exposed to the React frontend or returned by `/api/settings/status`. Always replace the default `AUTH_SECRET` with a strong random value when setting `AUTH_REQUIRED=true`.
3. **Path & URL validation** — GitHub owner/repository segments are validated with a strict allowlist regex (`validate_repo_segment`), and external links rendered in the UI allow only `http:` and `https:` protocols.
4. **CSV export hardening** — Spreadsheet exports neutralize formula-injection prefixes (`=`, `+`, `-`, `@`, `\t`, `\r`).
5. **Respect for GitHub API limits** — Sync requests honor `X-RateLimit-Remaining`, surface HTTP `429` cleanly, and use local TTL caching (`CACHE_TTL_SECONDS`).
6. **Optional SaaS billing webhooks** — When `BILLING_PROVIDER` is configured (`stripe` or `lemon_squeezy`), webhook payloads require HMAC signature verification.

## Supported Versions

| Version | Supported |
|---|---|
| `0.1.x` | Yes |
