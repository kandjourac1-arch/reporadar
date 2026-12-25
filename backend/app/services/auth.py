import base64
import hashlib
import hmac
import json
import secrets
import sqlite3
import time
from datetime import datetime, timedelta, timezone

from fastapi import Depends, HTTPException, Request

from app.config import settings
from app.db import get_db
from app.schemas import AuthTokenResponse, UserProfile
from app.services.repo_store import utc_now_iso


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(data: str) -> bytes:
    padding = "=" * (-len(data) % 4)
    return base64.urlsafe_b64decode(data + padding)


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    dk = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=2**14, r=8, p=1, dklen=32)
    return f"scrypt${_b64url_encode(salt)}${_b64url_encode(dk)}"


def verify_password(password: str, stored_hash: str) -> bool:
    try:
        scheme, salt_b64, dk_b64 = stored_hash.split("$", 2)
        if scheme != "scrypt":
            return False
        salt = _b64url_decode(salt_b64)
        expected = _b64url_decode(dk_b64)
        actual = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=2**14, r=8, p=1, dklen=len(expected))
        return hmac.compare_digest(actual, expected)
    except Exception:
        return False


def create_access_token(user: UserProfile) -> tuple[str, str]:
    now = int(time.time())
    exp = now + max(1, settings.auth_token_ttl_hours) * 3600
    header = _b64url_encode(json.dumps({"alg": "HS256", "typ": "JWT"}).encode("utf-8"))
    payload = _b64url_encode(
        json.dumps(
            {
                "sub": str(user.id),
                "email": user.email,
                "wid": user.workspace_id,
                "role": user.role,
                "iat": now,
                "exp": exp,
            }
        ).encode("utf-8")
    )
    signing_input = f"{header}.{payload}".encode("ascii")
    sig = hmac.new(settings.auth_secret.encode("utf-8"), signing_input, hashlib.sha256).digest()
    token = f"{header}.{payload}.{_b64url_encode(sig)}"
    expires_at = datetime.fromtimestamp(exp, tz=timezone.utc).isoformat()
    return token, expires_at


def decode_access_token(token: str) -> dict:
    try:
        parts = token.split(".")
        if len(parts) != 3:
            raise ValueError("Malformed token")
        header_b64, payload_b64, sig_b64 = parts
        signing_input = f"{header_b64}.{payload_b64}".encode("ascii")
        expected_sig = hmac.new(settings.auth_secret.encode("utf-8"), signing_input, hashlib.sha256).digest()
        actual_sig = _b64url_decode(sig_b64)
        if not hmac.compare_digest(expected_sig, actual_sig):
            raise ValueError("Invalid signature")
        payload = json.loads(_b64url_decode(payload_b64).decode("utf-8"))
        if int(payload.get("exp", 0)) < int(time.time()):
            raise ValueError("Token expired")
        return payload
    except Exception as exc:
        raise HTTPException(status_code=401, detail="Invalid or expired authentication token.") from exc


def register_user(email: str, password: str) -> AuthTokenResponse:
    clean_email = email.strip().lower()
    if "@" not in clean_email or "." not in clean_email.split("@")[-1]:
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
    if not row or not verify_password(password, str(row["password_hash"])):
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
    user_id = payload.get("sub")
    with get_db() as conn:
        row = conn.execute("SELECT * FROM users WHERE id = ?", (int(user_id),)).fetchone()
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
