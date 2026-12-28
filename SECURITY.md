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

1. **Local single-owner authentication by default** — `AUTH_REQUIRED=true` is the default. First run creates the owner through a one-time `POST /api/auth/setup`; there is no public registration endpoint. Passwords use scrypt. Login lockout is persisted in SQLite (`MAX_FAILED_LOGINS`, `LOGIN_LOCKOUT_MINUTES`). Setting `AUTH_REQUIRED=false` is an explicit, documented local-only bypass.
2. **HttpOnly session cookie + CSRF** — sessions use opaque `srs_…` tokens whose HMAC-SHA256 hashes (peppered with `AUTH_SECRET` or an auto-generated persistent secret in `app_meta`) are stored in SQLite. Browsers receive `reporadar_session` (HttpOnly, SameSite=Strict, Secure on HTTPS) and a readable `reporadar_csrf` cookie; cookie-authenticated mutations require both a matching `X-CSRF-Token` header and an allowed `Origin`/`Referer`. The SPA never stores tokens in `localStorage`. Password changes revoke all other sessions. Independently of the session, every state-changing request with a foreign `Origin`/`Referer` is rejected, including in `AUTH_REQUIRED=false` mode and on setup/login, and requests for an unknown `Host` name get HTTP 400 (DNS-rebinding protection, see `ALLOWED_HOSTS`).
3. **Read-only analysis of external repositories** — Repository Intelligence reads public metadata, README text, and root manifests (`package.json`, `requirements.txt`, `pyproject.toml`, `Cargo.toml`, `go.mod`) via the provider REST API. It **never** clones or executes untrusted code from third-party repositories.
4. **Backend-only secrets & safe data export** — `GITHUB_TOKEN`, `AUTH_SECRET`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_SECRET_KEY`, and `LEMON_SQUEEZY_WEBHOOK_SECRET` stay strictly in the backend environment and are never returned by `/api/settings/status` or any other API. The raw SQLite download endpoint was removed: `GET /api/settings/export` (owner-only) returns portable JSON excluding `users`, `sessions`, `app_meta`, `license_state`, and `billing_events`. Full database backups are only created locally via `scripts/backup_db.py` (online SQLite backup, integrity check, mode 0600); `scripts/restore_db.py` requires `--confirm` and writes a safety backup first.
5. **Verified, idempotent billing webhooks** — Stripe and Lemon Squeezy webhooks fail closed when the secret is missing, verify HMAC signatures (Stripe also enforces timestamp tolerance), reject oversized/malformed bodies, deduplicate by `(provider, event_id)`, ignore events older than the last applied event, and treat handling as transactional (`processing → processed/failed`). Full refunds, expirations, and unpaid statuses revoke the local Pro entitlement. A local simulation endpoint no longer exists.
6. **Least-privilege admin actions** — bulk JSON export, Ollama diagnostics, snapshot purge (requires `confirm=true`), and SQLite compaction are owner/admin-only. Destructive maintenance is not reachable by regular sessions.
7. **Input, export and URL hardening** — repository path segments are validated with a strict allowlist regex; external links rendered in the UI and stored in exports allow only `http:` / `https:` (no credentials, control characters, or markup-breaking characters); Markdown exports escape all untrusted fields; HTML digest exports are served with a sandbox CSP; CSV exports neutralize formula-injection prefixes (`=`, `+`, `-`, `@`, `\t`, `\r`); SQLite `LIKE` wildcards in search terms are escaped.
8. **Rate limits and proxy trust** — in-memory sliding-window limiters guard login/setup, forced syncs, external search/discovery, digests, and ideas. `X-Forwarded-For` / `X-Real-IP` are honoured only when the direct peer belongs to `TRUSTED_PROXIES` (default loopback).
9. **Hardened local deployment** — Docker Compose publishes nginx on `127.0.0.1:8080` only, keeps the backend off the host network, defaults `AUTH_REQUIRED=true`, runs non-root with read-only root filesystems, `cap_drop: ALL` and `no-new-privileges`.
10. **Respect for GitHub API limits** — syncs honor rate-limit headers, surface HTTP `429` cleanly, and use local TTL caching (`CACHE_TTL_SECONDS`).

## Supported Versions

| Version | Supported |
|---|---|
| `0.1.x` | Yes |
