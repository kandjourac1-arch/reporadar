"""Shared test configuration.

Windows/CPython 3.12 workarounds (test process only, production code untouched)
------------------------------------------------------------------------------
1. Starlette's ``TestClient`` starts a fresh anyio/asyncio proactor event loop for every
   request when it is not used as a context manager. Each proactor loop creates a self-pipe
   through ``socket.socketpair()``, which on Windows is emulated with a loopback TCP
   connection. A full test run performs hundreds of such requests, exhausting the Windows
   ephemeral port range (TIME_WAIT) and making later loopback connects block inside
   ``socket._fallback_socketpair``.

   On Windows every ``TestClient`` therefore shares one session-wide blocking portal (one
   event loop) that is closed when pytest finishes.

2. The stdlib ``_fallback_socketpair`` uses a non-blocking ``connect()`` followed by a
   blocking ``accept()``. Under load that connect may complete asynchronously, leaving
   ``accept()`` blocked forever. The patched version uses a blocking connect/accept with a
   short timeout and retries transient failures (also covers pytest-asyncio's per-test
   event loops).
"""

import os
import socket
import time
from contextlib import contextmanager

from app.config import settings

# Host name used by Starlette's TestClient (unknown hosts are rejected by the API).
settings.allowed_hosts = [*settings.allowed_hosts, "testserver"]

if os.name == "nt":
    import anyio.from_thread
    import starlette.testclient as _testclient

    _original_socketpair = socket.socketpair

    def _safe_windows_socketpair(family=None, type=socket.SOCK_STREAM, proto=0):
        if family not in (None, socket.AF_INET) or type != socket.SOCK_STREAM or proto != 0:
            return _original_socketpair(family, type, proto)
        last_error: OSError | None = None
        for attempt in range(40):
            lsock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
            csock = None
            try:
                lsock.settimeout(2.0)
                lsock.bind(("127.0.0.1", 0))
                lsock.listen(1)
                host, port = lsock.getsockname()[:2]
                csock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
                csock.settimeout(2.0)
                csock.connect((host, port))
                ssock, _ = lsock.accept()
                ssock.settimeout(None)
                csock.settimeout(None)
                return ssock, csock
            except OSError as exc:  # transient port pressure / timeout -> retry
                last_error = exc
                if csock is not None:
                    csock.close()
                time.sleep(min(0.5, 0.05 * (attempt + 1)))
            finally:
                lsock.close()
        assert last_error is not None
        raise last_error

    socket.socketpair = _safe_windows_socketpair

    _shared_portal = None
    _shared_portal_cm = None

    def _get_shared_portal():
        global _shared_portal, _shared_portal_cm
        if _shared_portal is None:
            _shared_portal_cm = anyio.from_thread.start_blocking_portal(backend="asyncio")
            _shared_portal = _shared_portal_cm.__enter__()
        return _shared_portal

    @contextmanager
    def _shared_portal_factory(self):
        if getattr(self, "portal", None) is not None:
            yield self.portal
        else:
            yield _get_shared_portal()

    _testclient.TestClient._portal_factory = _shared_portal_factory

    def pytest_sessionfinish(session, exitstatus):  # noqa: ARG001
        global _shared_portal, _shared_portal_cm
        if _shared_portal_cm is not None:
            try:
                _shared_portal_cm.__exit__(None, None, None)
            except Exception:
                pass
            _shared_portal = None
            _shared_portal_cm = None
