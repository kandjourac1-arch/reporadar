import base64
import hashlib
import hmac
import re
import secrets
import sqlite3
from datetime import datetime, timedelta, timezone

from fastapi import Depends, HTTPException, Request, Response

from app.config import INSECURE_DEFAULT_AUTH_SECRET, settings
from app.db import get_db, get_meta, set_meta
from app.schemas import AuthTokenResponse, UserProfile
from app.services.repo_store import utc_now_iso
from app.services.security import origin_allowed

SESSION_COOKIE = "reporadar_session"
CSRF_COOKIE = "reporadar_csrf"
CSRF_HEADER = "x-csrf-token"
_MUTATING_METHODS = frozenset({"POST", "PUT", "PATCH", "DELETE"})
_EMAIL_RE = re.compile(
    r"^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$"
)
_MAX_TOKEN_LENGTH = 512
_DUMMY_PASSWORD_HASH = ""


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(data: str) -> bytes:
    padding = "=" * (-len(data) % 4)
    return base64.urlsafe_b64decode(data + padding)


def _parse_iso(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        return parsed
    except ValueError:
        return None


def validate_auth_configuration() -> None:
    """Fail fast when an explicitly weak AUTH_SECRET is configured for auth-required mode.

    An empty AUTH_SECRET is supported: a strong random secret is generated once and persisted
    in the local database (app_meta), avoiding the old ephemeral per-process secret.
    """
    if not settings.auth_required:
        return
    secret = (settings.auth_secret or "").strip()
    if secret and (secret == INSECURE_DEFAULT_AUTH_SECRET or len(secret) < 32):
        raise RuntimeError(
            "Insecure AUTH_SECRET configuration: set AUTH_SECRET to a unique random string "
            "of at least 32 characters (or leave it empty to auto-generate one locally)."
        )


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    dk = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=2**14, r=8, p=1, dklen=32)
    return f"scrypt${_b64url_encode(salt)}${_b64url_encode(dk)}"


_DUMMY_PASSWORD_HASH = hash_password(secrets.token_urlsafe(32))


def verify_password(password: str, stored_hash: str) -> bool:
    try:
        scheme, salt_b64, dk_b64 = stored_hash.split("$", 2)
        if scheme != "scrypt":
            return False
        salt = _b64url_decode(salt_b64)
        expected = _b64url_decode(dk_b64)
        if len(salt) < 16 or len(expected) != 32:
            return False
        actual = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=2**14, r=8, p=1, dklen=len(expected))
        return hmac.compare_digest(actual, expected)
    except Exception:
        return False


def _password_is_acceptable(password: str) -> bool:
    if len(password) < 10 or len(password) > 256:
        return False
    if not password.strip():
        return False
    weak = {"password12", "password123", "1234567890", "qwertyuiop", "reporadar1", "changeme123"}
    return password.lower() not in weak


def _get_or_create_pepper(conn: sqlite3.Connection) -> str:
    secret = (settings.auth_secret or "").strip()
    if secret and secret != INSECURE_DEFAULT_AUTH_SECRET and len(secret) >= 32:
        return secret
    existing = get_meta(conn, "auth_secret")
    if existing and len(existing) >= 32:
        return existing
    generated = secrets.token_urlsafe(48)
    set_meta(conn, "auth_secret", generated)
    return generated


def _hash_session_token(conn: sqlite3.Connection, token: str) -> str:
    pepper = _get_or_create_pepper(conn)
    return hmac.new(pepper.encode("utf-8"), token.encode("utf-8"), hashlib.sha256).hexdigest()


def _normalize_email(email: str) -> str:
    clean = email.strip().lower()
    if len(clean) > 160 or not _EMAIL_RE.match(clean):
        raise HTTPException(status_code=422, detail="Please provide a valid email address.")
    return clean


def _row_to_user(row: sqlite3.Row) -> UserProfile:
    return UserProfile(
        id=int(row["id"]),
        email=str(row["email"]),
        role=str(row["role"] or "owner"),
        created_at=str(row["created_at"]),
    )


def _create_session_row(
    conn: sqlite3.Connection,
    user_id: int,
    request: Request | None,
) -> tuple[str, str]:
    token = f"srs_{secrets.token_urlsafe(32)}"
    now = datetime.now(timezone.utc)
    expires = now + timedelta(hours=max(1, int(settings.auth_token_ttl_hours)))
    conn.execute(
        """
        INSERT INTO sessions (token_hash, user_id, created_at, expires_at, ip_address, user_agent)
        VALUES (?, ?, ?, ?, ?, ?)
        """,
        (
            _hash_session_token(conn, token),
            user_id,
            now.isoformat(),
            expires.isoformat(),
            (request.client.host[:64] if request and request.client else None),
            (request.headers.get("user-agent", "")[:256] if request else None),
        ),
    )
    return token, expires.isoformat()


def count_users() -> int:
    with get_db() as conn:
        return int(conn.execute("SELECT COUNT(*) FROM users").fetchone()[0])


def setup_required() -> bool:
    return settings.auth_required and count_users() == 0


def setup_owner(email: str, password: str, request: Request | None = None) -> AuthTokenResponse:
    clean_email = _normalize_email(email)
    if not _password_is_acceptable(password):
        raise HTTPException(
            status_code=422,
            detail="Password must be 10-256 characters and not a trivial/common password.",
        )
    pw_hash = hash_password(password)
    now = utc_now_iso()
    with get_db() as conn:
        try:
            conn.execute("BEGIN IMMEDIATE")
            existing = int(conn.execute("SELECT COUNT(*) FROM users").fetchone()[0])
            if existing > 0:
                raise HTTPException(
                    status_code=409,
                    detail="Initial setup is already complete. Sign in instead.",
                )
            cur = conn.execute(
                "INSERT INTO users (email, password_hash, role, created_at) VALUES (?, ?, 'owner', ?)",
                (clean_email, pw_hash, now),
            )
            uid = int(cur.lastrowid)
            token, expires_at = _create_session_row(conn, uid, request)
        except sqlite3.IntegrityError as exc:
            raise HTTPException(status_code=409, detail="Initial setup is already complete.") from exc
    user = UserProfile(id=uid, email=clean_email, role="owner", created_at=now)
    return AuthTokenResponse(access_token=token, expires_at=expires_at, user=user)


def authenticate_user(email: str, password: str, request: Request | None = None) -> AuthTokenResponse:
    clean_email = email.strip().lower()
    now_dt = datetime.now(timezone.utc)
    now_iso = now_dt.isoformat()
    pending_error: HTTPException | None = None
    token = ""
    expires_at = ""
    user: UserProfile | None = None
    with get_db() as conn:
        row = conn.execute("SELECT * FROM users WHERE email = ?", (clean_email,)).fetchone()
        if not row:
            verify_password(password, _DUMMY_PASSWORD_HASH)
            pending_error = HTTPException(status_code=401, detail="Invalid email or password.")
        else:
            locked_until = _parse_iso(row["locked_until"])
            if locked_until and locked_until > now_dt:
                verify_password(password, _DUMMY_PASSWORD_HASH)
                pending_error = HTTPException(
                    status_code=429,
                    detail="Too many failed sign-in attempts. Please try again later.",
                    headers={"Retry-After": str(max(1, int((locked_until - now_dt).total_seconds())))},
                )
            elif not verify_password(password, str(row["password_hash"])):
                attempts = int(row["failed_login_attempts"] or 0) + 1
                locked_iso = None
                if attempts >= max(3, int(settings.max_failed_logins)):
                    locked_iso = (now_dt + timedelta(minutes=int(settings.login_lockout_minutes))).isoformat()
                    attempts = 0
                conn.execute(
                    "UPDATE users SET failed_login_attempts = ?, locked_until = ? WHERE id = ?",
                    (attempts, locked_iso, row["id"]),
                )
                pending_error = HTTPException(status_code=401, detail="Invalid email or password.")
            else:
                conn.execute(
                    "UPDATE users SET failed_login_attempts = 0, locked_until = NULL WHERE id = ?",
                    (row["id"],),
                )
                conn.execute("DELETE FROM sessions WHERE expires_at < ? OR revoked_at IS NOT NULL", (now_iso,))
                token, expires_at = _create_session_row(conn, int(row["id"]), request)
                user = _row_to_user(row)
    if pending_error is not None:
        raise pending_error
    assert user is not None
    return AuthTokenResponse(access_token=token, expires_at=expires_at, user=user)


def _extract_bearer(request: Request) -> str | None:
    auth_header = request.headers.get("authorization", "")
    if auth_header.lower().startswith("bearer "):
        token = auth_header[7:].strip()
        return token or None
    return None


def _lookup_session(conn: sqlite3.Connection, token: str) -> sqlite3.Row | None:
    if not token or len(token) > _MAX_TOKEN_LENGTH:
        return None
    token_hash = _hash_session_token(conn, token)
    return conn.execute(
        """
        SELECT s.id AS session_id, s.revoked_at, s.expires_at, u.*
        FROM sessions s
        JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ?
        """,
        (token_hash,),
    ).fetchone()


def _validate_csrf(request: Request) -> None:
    if not origin_allowed(request):
        raise HTTPException(status_code=403, detail="Cross-origin request rejected.")
    csrf_cookie = request.cookies.get(CSRF_COOKIE, "")
    csrf_header = request.headers.get(CSRF_HEADER, "")
    if not csrf_cookie or not csrf_header or not hmac.compare_digest(csrf_cookie, csrf_header):
        raise HTTPException(status_code=403, detail="CSRF validation failed.")


def _resolve_session(request: Request) -> tuple[UserProfile, sqlite3.Row | None, bool] | None:
    """Return (user, session_row, via_cookie) for a valid session token, else None."""
    bearer = _extract_bearer(request)
    cookie_token = request.cookies.get(SESSION_COOKIE) if not bearer else None
    token = bearer or cookie_token
    if not token:
        return None
    via_cookie = bool(cookie_token and not bearer)
    with get_db() as conn:
        row = _lookup_session(conn, token)
    if not row or row["revoked_at"]:
        return None
    expires = _parse_iso(row["expires_at"])
    if not expires or expires <= datetime.now(timezone.utc):
        return None
    if via_cookie and request.method.upper() in _MUTATING_METHODS:
        _validate_csrf(request)
    return _row_to_user(row), row, via_cookie


def get_optional_user(request: Request) -> UserProfile | None:
    resolved = _resolve_session(request)
    return resolved[0] if resolved else None


def get_current_user(request: Request) -> UserProfile:
    resolved = _resolve_session(request)
    if resolved:
        return resolved[0]
    if not settings.auth_required:
        return UserProfile(
            id=0,
            email="local@reporadar.local",
            role="owner",
            created_at=utc_now_iso(),
        )
    raise HTTPException(status_code=401, detail="Authentication required.")


def require_admin(user: UserProfile = Depends(get_current_user)) -> UserProfile:
    if user.role not in ("owner", "admin"):
        raise HTTPException(status_code=403, detail="Owner privileges required.")
    return user


def revoke_current_session(request: Request) -> None:
    token = _extract_bearer(request) or request.cookies.get(SESSION_COOKIE)
    if not token:
        return
    with get_db() as conn:
        token_hash = _hash_session_token(conn, token)
        conn.execute(
            "UPDATE sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL",
            (utc_now_iso(), token_hash),
        )


def require_csrf_for_cookie(request: Request) -> None:
    if not _extract_bearer(request) and request.cookies.get(SESSION_COOKIE):
        if request.method.upper() in _MUTATING_METHODS:
            _validate_csrf(request)


def change_password(user: UserProfile, current_password: str, new_password: str, request: Request) -> None:
    if user.id <= 0:
        raise HTTPException(status_code=400, detail="Password change requires a signed-in owner account.")
    if not _password_is_acceptable(new_password):
        raise HTTPException(
            status_code=422,
            detail="New password must be 10-256 characters and not a trivial/common password.",
        )
    with get_db() as conn:
        row = conn.execute("SELECT password_hash FROM users WHERE id = ?", (user.id,)).fetchone()
        if not row or not verify_password(current_password, str(row["password_hash"])):
            raise HTTPException(status_code=401, detail="Current password is incorrect.")
        if verify_password(new_password, str(row["password_hash"])):
            raise HTTPException(status_code=422, detail="New password must differ from the current password.")
        conn.execute(
            "UPDATE users SET password_hash = ?, failed_login_attempts = 0, locked_until = NULL WHERE id = ?",
            (hash_password(new_password), user.id),
        )
        current_token = _extract_bearer(request) or request.cookies.get(SESSION_COOKIE)
        keep_hash = _hash_session_token(conn, current_token) if current_token else ""
        conn.execute(
            "UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND token_hash != ? AND revoked_at IS NULL",
            (utc_now_iso(), user.id, keep_hash),
        )


def _cookie_secure(request: Request) -> bool:
    if settings.cookie_secure is not None:
        return bool(settings.cookie_secure)
    forwarded = request.headers.get("x-forwarded-proto", "").split(",")[0].strip().lower()
    return request.url.scheme == "https" or forwarded == "https"


def set_auth_cookies(response: Response, request: Request, token: str) -> str:
    max_age = max(1, int(settings.auth_token_ttl_hours)) * 3600
    secure = _cookie_secure(request)
    csrf_token = secrets.token_urlsafe(24)
    response.set_cookie(
        SESSION_COOKIE,
        token,
        max_age=max_age,
        httponly=True,
        secure=secure,
        samesite="strict",
        path="/",
    )
    response.set_cookie(
        CSRF_COOKIE,
        csrf_token,
        max_age=max_age,
        httponly=False,
        secure=secure,
        samesite="strict",
        path="/",
    )
    return csrf_token


def clear_auth_cookies(response: Response, request: Request) -> None:
    secure = _cookie_secure(request)
    for name in (SESSION_COOKIE, CSRF_COOKIE):
        response.delete_cookie(name, path="/", secure=secure, httponly=(name == SESSION_COOKIE), samesite="strict")
