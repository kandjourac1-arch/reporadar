import os
import tempfile
from contextlib import contextmanager

from fastapi.testclient import TestClient

from app.config import settings
from app.db import init_db
from app.main import app


@contextmanager
def _temp_auth_env():
    saved = {
        "database_path": settings.database_path,
        "auth_required": settings.auth_required,
        "auth_secret": settings.auth_secret,
    }
    fd, path = tempfile.mkstemp(suffix=".db")
    os.close(fd)
    settings.database_path = path
    settings.auth_required = False
    settings.auth_secret = "test-secret-key-for-hs256-tokens"
    init_db()
    try:
        yield
    finally:
        for k, v in saved.items():
            setattr(settings, k, v)
        for suffix in ("", "-wal", "-shm"):
            p = path + suffix
            if os.path.exists(p):
                try:
                    os.remove(p)
                except OSError:
                    pass


def test_auth_register_login_me_and_tamper():
    with _temp_auth_env():
        client = TestClient(app)

        # Local mode returns default local profile without token
        local_me = client.get("/api/auth/me")
        assert local_me.status_code == 200
        assert local_me.json()["workspace_id"] == "default"

        # Enable SaaS auth enforcement
        settings.auth_required = True
        assert client.get("/api/auth/me").status_code == 401

        # Register user
        reg = client.post(
            "/api/auth/register",
            json={"email": "founder@example.com", "password": "strongpassword123"},
        )
        assert reg.status_code == 201
        token = reg.json()["access_token"]
        ws_id = reg.json()["user"]["workspace_id"]
        assert ws_id.startswith("ws_")

        # Duplicate email rejected
        dup = client.post(
            "/api/auth/register",
            json={"email": "founder@example.com", "password": "strongpassword123"},
        )
        assert dup.status_code == 409

        # Wrong password rejected
        bad_login = client.post(
            "/api/auth/login",
            json={"email": "founder@example.com", "password": "wrongpassword"},
        )
        assert bad_login.status_code == 401

        # Valid login works
        ok_login = client.post(
            "/api/auth/login",
            json={"email": "founder@example.com", "password": "strongpassword123"},
        )
        assert ok_login.status_code == 200

        # /me returns authenticated user
        me = client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
        assert me.status_code == 200
        assert me.json()["email"] == "founder@example.com"
        assert me.json()["workspace_id"] == ws_id

        # Tampered token rejected
        tampered = token[:-4] + "AAAA"
        assert (
            client.get("/api/auth/me", headers={"Authorization": f"Bearer {tampered}"}).status_code
            == 401
        )
