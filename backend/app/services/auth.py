import base64
import hashlib
import hmac
import json
import re
import secrets
import sqlite3
import time
from datetime import datetime, timezone

from fastapi import Depends, HTTPException, Request

from app.config import INSECURE_DEFAULT_AUTH_SECRET, settings
from app.db import get_db
from app.schemas import AuthTokenResponse, UserProfile
from app.services.repo_store import utc_now_iso

_EPHEMERAL_LOCAL_SECRET = secrets.token_urlsafe(48)
_EMAIL_RE = re.compile(r"^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$")
_MAX_TOKEN_LENGTH = 4096


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(data: str) -> bytes:
    padding = "=" * (-len(data) % 4)
    return base64.urlsafe_b64decode(data + padding)


def _get_signing_secret() -> str:
    secret = (settings.auth_secret or "").strip()
    is_weak = (not secret) or (secret == INSECURE_DEFAULT_AUTH_SECRET) or (len(secret) < 32)
    if settings.auth_required and is_weak:
        raise HTTPException(
            status_code=500,
            detail="Server authentication secret is missing or too weak. Configure a strong AUTH_SECRET (min 32 chars).",
        )
    return _EPHEMERAL_LOCAL_SECRET if is_weak else secret


def validate_auth_configuration() -> None:
    """Fail fast at startup when AUTH_REQUIRED=true and AUTH_SECRET is unsafe."""
    if not settings.auth_required:
        return
    secret = (settings.auth_secret or "").strip()
    if not secret or secret == INSECURE_DEFAULT_AUTH_SECRET or len(secret) < 32:
        raise RuntimeError(
            "Insecure AUTH_SECRET configuration: when AUTH_REQUIRED=true, set AUTH_SECRET "
            "to a unique random string of at least 32 characters."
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


def create_access_token(user: UserProfile) -> tuple[str, str]:
    secret = _get_signing_secret()
    now = int(time.time())
    exp = now + max(1, min(int(settings.auth_token_ttl_hours), 720)) * 3600
    header = _b64url_encode(json.dumps({"alg": "HS256", "typ": "JWT"}, separators=(",", ":")).encode("utf-8"))
    payload = _b64url_encode(
        json.dumps(
            {
                "sub": str(user.id),
                "email": user.email,
                "wid": user.workspace_id,
                "role": user.role,
                "iat": now,
                "exp": exp,
            },
            separators=(",", ":"),
        ).encode("utf-8")
    )
    signing_input = f"{header}.{payload}".encode("ascii")
    sig = hmac.new(secret.encode("utf-8"), signing_input, hashlib.sha256).digest()
    token = f"{header}.{payload}.{_b64url_encode(sig)}"
    expires_at = datetime.fromtimestamp(exp, tz=timezone.utc).isoformat()
    return token, expires_at


def decode_access_token(token: str) -> dict:
    secret = _get_signing_secret()
    try:
        if not token or len(token) > _MAX_TOKEN_LENGTH:
            raise ValueError("Invalid token length")
        parts = token.split(".")
        if len(parts) != 3:
            raise ValueError("Malformed token")
        header_b64, payload_b64, sig_b64 = parts
        signing_input = f"{header_b64}.{payload_b64}".encode("ascii")
        expected_sig = hmac.new(secret.encode("utf-8"), signing_input, hashlib.sha256).digest()
        actual_sig = _b64url_decode(sig_b64)
        if not hmac.compare_digest(expected_sig, actual_sig):
            raise ValueError("Invalid signature")
        header = json.loads(_b64url_decode(header_b64).decode("utf-8"))
        if not isinstance(header, dict) or header.get("alg") != "HS256" or header.get("typ") != "JWT":
            raise ValueError("Unsupported token header")
        payload = json.loads(_b64url_decode(payload_b64).decode("utf-8"))
        if not isinstance(payload, dict):
            raise ValueError("Invalid token payload")
        now = int(time.time())
        exp = payload.get("exp")
        iat = payload.get("iat")
        if isinstance(exp, bool) or not isinstance(exp, int) or exp <= now:
            raise ValueError("Token expired")
        if isinstance(iat, bool) or not isinstance(iat, int) or iat > now + 60:
            raise ValueError("Invalid iat claim")
        sub = payload.get("sub")
        if not isinstance(sub, str) or not sub.isdigit() or int(sub) <= 0:
            raise ValueError("Invalid sub claim")
        return payload
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=401, detail="Invalid or expired authentication token.") from exc


def register_user(email: str, password: str) -> AuthTokenResponse:
    clean_email = email.strip().lower()
    if len(clean_email) > 160 or not _EMAIL_RE.match(clean_email):
        raise HTTPException(status_code=422, detail="Please provide a valid email address.")
    pw_hash = hash_password(password)
    workspace_id = f"ws_{secrets.token_hex(8)}"
    now = utc_now_iso()
    try:
        with get_db() as conn:
            cur = conn.execute(
                """
                INSERT INTO users (email, password_hash, workspace_id, role, created_at)
                VALUES (?, ?, ?, 'user', ?)
                """,
                (clean_email, pw_hash, workspace_id, now),
            )
            uid = int(cur.lastrowid)
    except sqlite3.IntegrityError as exc:
        raise HTTPException(status_code=409, detail="An account with this email already exists.") from exc

    user = UserProfile(id=uid, email=clean_email, workspace_id=workspace_id, role="user", created_at=now)
    token, expires_at = create_access_token(user)
    return AuthTokenResponse(access_token=token, expires_at=expires_at, user=user)


def authenticate_user(email: str, password: str) -> AuthTokenResponse:
    clean_email = email.strip().lower()
    with get_db() as conn:
        row = conn.execute("SELECT * FROM users WHERE email = ?", (clean_email,)).fetchone()
    if not row:
        # Equalize response time to reduce email enumeration via timing side-channel
        verify_password(password, _DUMMY_PASSWORD_HASH)
        raise HTTPException(status_code=401, detail="Invalid email or password.")
    if not verify_password(password, str(row["password_hash"])):
        raise HTTPException(status_code=401, detail="Invalid email or password.")

    user = UserProfile(
        id=int(row["id"]),
        email=str(row["email"]),
        workspace_id=str(row["workspace_id"]),
        role=str(row["role"]),
        created_at=str(row["created_at"]),
    )
    token, expires_at = create_access_token(user)
    return AuthTokenResponse(access_token=token, expires_at=expires_at, user=user)


def get_optional_user(request: Request) -> UserProfile | None:
    auth_header = request.headers.get("authorization", "")
    if not auth_header.lower().startswith("bearer "):
        return None
    token = auth_header[7:].strip()
    if not token:
        return None
    payload = decode_access_token(token)
    user_id = int(payload["sub"])
    with get_db() as conn:
        row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=401, detail="User account no longer exists.")
    return UserProfile(
        id=int(row["id"]),
        email=str(row["email"]),
        workspace_id=str(row["workspace_id"]),
        role=str(row["role"]),
        created_at=str(row["created_at"]),
    )


def get_current_user(request: Request) -> UserProfile:
    user = get_optional_user(request)
    if user:
        return user
    if not settings.auth_required:
        return UserProfile(
            id=0,
            email="local@reporadar.dev",
            workspace_id="default",
            role="owner",
            created_at=utc_now_iso(),
        )
    raise HTTPException(status_code=401, detail="Authentication required.")


def require_admin(user: UserProfile = Depends(get_current_user)) -> UserProfile:
    if settings.auth_required and user.role not in ("owner", "admin"):
        raise HTTPException(status_code=403, detail="Administrator privileges required.")
    return user
