import re
import threading
import time
from collections import deque
from urllib.parse import urlparse

from fastapi import HTTPException, Request

_CONTROL_OR_UNSAFE_URL_RE = re.compile(r"[\x00-\x20\x7f\"'<>()`\\]")
_FILENAME_SANITIZE_RE = re.compile(r"[^A-Za-z0-9._-]+")
_LOCAL_HOSTS = frozenset({"localhost", "127.0.0.1", "::1"})
_CSV_DANGEROUS_PREFIXES = ("=", "+", "-", "@", "\t", "\r", "\n")


def sanitize_http_url(url: str | None, max_len: int = 2048) -> str | None:
    """Allow only clean http/https URLs without credentials or markup-breaking chars."""
    if not url:
        return None
    cleaned = str(url).strip()
    if not cleaned or len(cleaned) > max_len:
        return None
    if _CONTROL_OR_UNSAFE_URL_RE.search(cleaned):
        return None
    try:
        parsed = urlparse(cleaned)
    except ValueError:
        return None
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        return None
    if parsed.username is not None or parsed.password is not None:
        return None
    return cleaned


def validate_service_url(url: str | None, *, require_https_unless_local: bool = False) -> str | None:
    """Validate backend service endpoints (GitHub API, Ollama)."""
    cleaned = sanitize_http_url(url)
    if not cleaned:
        return None
    parsed = urlparse(cleaned)
    hostname = (parsed.hostname or "").lower()
    if not hostname:
        return None
    if require_https_unless_local and parsed.scheme != "https" and hostname not in _LOCAL_HOSTS:
        return None
    return cleaned.rstrip("/")


def safe_filename(name: str, fallback: str = "export", max_len: int = 80) -> str:
    cleaned = _FILENAME_SANITIZE_RE.sub("_", str(name or "")).strip("._-")
    if len(cleaned) > max_len:
        cleaned = cleaned[:max_len].strip("._-")
    return cleaned or fallback


def escape_md_text(text: str | None) -> str:
    """Neutralize characters that break Markdown structure or inject links."""
    if not text:
        return ""
    return (
        str(text)
        .replace("\r", " ")
        .replace("\n", " ")
        .replace("[", "\\[")
        .replace("]", "\\]")
    )


def escape_like_pattern(term: str) -> str:
    """Escape SQLite LIKE wildcards when using ESCAPE '\\'."""
    return term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def csv_safe(value: object) -> str:
    """Mitigate CSV formula injection (including leading whitespace / newline variants)."""
    text = "" if value is None else str(value)
    if not text:
        return text
    if text[0] in _CSV_DANGEROUS_PREFIXES or text.lstrip(" \t\r\n")[:1] in ("=", "+", "-", "@"):
        return "'" + text
    return text


def get_client_ip(request: Request) -> str:
    """Return direct peer host without trusting spoofable forwarding headers."""
    return request.client.host if request.client and request.client.host else "unknown"


class SlidingWindowRateLimiter:
    """Lightweight bounded in-memory sliding-window rate limiter."""

    def __init__(self, max_requests: int, window_seconds: int, max_keys: int = 4096) -> None:
        self.max_requests = max(1, int(max_requests))
        self.window_seconds = max(1, int(window_seconds))
        self.max_keys = max(64, int(max_keys))
        self._buckets: dict[str, deque[float]] = {}
        self._lock = threading.Lock()

    def _prune(self, now: float) -> None:
        cutoff = now - self.window_seconds
        expired = [k for k, dq in self._buckets.items() if not dq or dq[-1] <= cutoff]
        for k in expired:
            del self._buckets[k]
        if len(self._buckets) >= self.max_keys:
            # Drop oldest active entries to keep memory strictly bounded
            oldest_keys = sorted(self._buckets, key=lambda k: self._buckets[k][-1])
            for k in oldest_keys[: max(1, len(self._buckets) - self.max_keys + 1)]:
                del self._buckets[k]

    def check(self, key: str, detail: str = "Too many requests. Please slow down and try again.") -> None:
        now = time.monotonic()
        cutoff = now - self.window_seconds
        with self._lock:
            if len(self._buckets) >= self.max_keys:
                self._prune(now)
            dq = self._buckets.get(key)
            if dq is None:
                dq = deque()
                self._buckets[key] = dq
            while dq and dq[0] <= cutoff:
                dq.popleft()
            if len(dq) >= self.max_requests:
                raise HTTPException(
                    status_code=429,
                    detail=detail,
                    headers={"Retry-After": str(self.window_seconds)},
                )
            dq.append(now)

    def reset(self) -> None:
        with self._lock:
            self._buckets.clear()


auth_login_limiter = SlidingWindowRateLimiter(max_requests=20, window_seconds=60)
auth_register_limiter = SlidingWindowRateLimiter(max_requests=15, window_seconds=300)
sync_force_limiter = SlidingWindowRateLimiter(max_requests=10, window_seconds=60)
