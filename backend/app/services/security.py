import ipaddress
import re
import threading
import time
from collections import deque
from functools import lru_cache
from urllib.parse import urljoin, urlparse

from fastapi import HTTPException, Request

from app.config import settings

_CONTROL_OR_UNSAFE_URL_RE = re.compile(r"[\x00-\x20\x7f\"'<>()`\\]")
_FILENAME_SANITIZE_RE = re.compile(r"[^A-Za-z0-9._-]+")
_LOCAL_HOSTS = frozenset({"localhost", "127.0.0.1", "::1"})
_CSV_DANGEROUS_PREFIXES = ("=", "+", "-", "@", "\t", "\r", "\n")
_MARKDOWN_SPECIAL_RE = re.compile(r"([\\`*_{}\[\]()#+\-.!|<>~])")
_WHITESPACE_RE = re.compile(r"\s+")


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


def same_origin_redirect(current_url: str, status_code: int, location: str | None) -> str | None:
    """Return the redirect target when it stays on the same origin, else None.

    Platforms answer 301 for renamed repositories. Credentials are attached to these requests,
    so a redirect to any other host is never followed.
    """
    if status_code not in (301, 302, 307, 308) or not location:
        return None
    target = urljoin(current_url, location)
    before, after = urlparse(current_url), urlparse(target)
    if (before.scheme, before.netloc) != (after.scheme, after.netloc):
        return None
    return target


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
    """Neutralize Markdown/HTML structure so untrusted text stays plain inline text.

    Escapes all CommonMark ASCII punctuation (links, emphasis, headings, tables, raw HTML,
    code spans) and collapses control characters/newlines onto a single line.
    """
    if text is None:
        return ""
    cleaned = "".join(" " if (ord(ch) < 32 or ord(ch) == 127) else ch for ch in str(text))
    cleaned = _WHITESPACE_RE.sub(" ", cleaned).strip()
    if not cleaned:
        return ""
    return _MARKDOWN_SPECIAL_RE.sub(r"\\\1", cleaned)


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


@lru_cache(maxsize=8)
def _parse_trusted_networks(entries: tuple[str, ...]) -> tuple[ipaddress._BaseNetwork, ...]:
    networks: list[ipaddress._BaseNetwork] = []
    for raw in entries:
        try:
            networks.append(ipaddress.ip_network(raw.strip(), strict=False))
        except ValueError:
            continue
    return tuple(networks)


def _is_trusted_proxy(ip: str) -> bool:
    networks = _parse_trusted_networks(tuple(settings.trusted_proxies))
    if not networks:
        return False
    try:
        addr = ipaddress.ip_address(ip)
    except ValueError:
        return False
    return any(addr in net for net in networks)


def _valid_ip(value: str | None) -> str | None:
    if not value:
        return None
    candidate = value.strip()
    try:
        return str(ipaddress.ip_address(candidate))
    except ValueError:
        return None


def get_client_ip(request: Request) -> str:
    """Resolve the client IP, honoring forwarding headers only from trusted proxies."""
    peer = request.client.host if request.client and request.client.host else "unknown"
    if not _is_trusted_proxy(peer):
        return peer
    real_ip = _valid_ip(request.headers.get("x-real-ip"))
    if real_ip:
        return real_ip
    forwarded = request.headers.get("x-forwarded-for", "")
    for part in forwarded.split(","):
        candidate = _valid_ip(part)
        if candidate:
            return candidate
    return peer


def host_allowed(request: Request) -> bool:
    """Reject unknown Host names, so a hostile domain rebound to 127.0.0.1 cannot read the API.

    IP literals are always accepted: DNS rebinding needs a *name* under the attacker's control.
    """
    raw = (request.headers.get("host") or "").strip()
    if not raw:
        return True  # HTTP/1.0 clients; browsers always send Host
    try:
        hostname = (urlparse(f"//{raw}").hostname or "").lower().rstrip(".")
    except ValueError:
        return False
    if not hostname:
        return False
    return _valid_ip(hostname) is not None or hostname in settings.accepted_hosts()


def origin_allowed(request: Request) -> bool:
    """Validate Origin/Referer for state-changing requests."""
    origin = request.headers.get("origin")
    if not origin:
        referer = request.headers.get("referer")
        if not referer:
            return True  # non-browser clients using cookie jars without Origin
        try:
            parsed = urlparse(referer)
            origin = f"{parsed.scheme}://{parsed.netloc}"
        except ValueError:
            return False
    normalized = origin.rstrip("/")
    allowed = {str(o).rstrip("/") for o in settings.cors_origins}
    host = request.headers.get("host", "")
    if host:
        allowed.add(f"http://{host}")
        allowed.add(f"https://{host}")
    return normalized in allowed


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
auth_setup_limiter = SlidingWindowRateLimiter(max_requests=10, window_seconds=300)
sync_force_limiter = SlidingWindowRateLimiter(max_requests=10, window_seconds=60)
external_api_limiter = SlidingWindowRateLimiter(max_requests=30, window_seconds=60)
search_limiter = SlidingWindowRateLimiter(max_requests=60, window_seconds=60)
digest_limiter = SlidingWindowRateLimiter(max_requests=20, window_seconds=60)


def reset_all_limiters() -> None:
    for limiter in (
        auth_login_limiter,
        auth_setup_limiter,
        sync_force_limiter,
        external_api_limiter,
        search_limiter,
        digest_limiter,
    ):
        limiter.reset()
