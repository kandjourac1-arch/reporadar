import asyncio
from contextlib import asynccontextmanager
from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.config import settings
from app.db import init_db
from app.routers import (
    auth,
    billing,
    collections,
    dashboard,
    digests,
    ideas,
    intelligence,
    repositories,
    settings as settings_router,
    trending,
    trends,
)
from app.services.auth import validate_auth_configuration
from app.services.scheduler import auto_sync_loop
from app.services.security import host_allowed, origin_allowed

_WEBHOOK_PREFIX = "/api/billing/webhooks/"
_SAFE_METHODS = frozenset({"GET", "HEAD", "OPTIONS"})


@asynccontextmanager
async def lifespan(_: FastAPI):
    validate_auth_configuration()
    init_db()
    stop_event = asyncio.Event()
    task: asyncio.Task | None = None
    if settings.auto_sync_enabled:
        task = asyncio.create_task(auto_sync_loop(stop_event))
    try:
        yield
    finally:
        if task:
            stop_event.set()
            task.cancel()
            try:
                await task
            except asyncio.CancelledError:
                pass


app = FastAPI(
    title=settings.app_name,
    version=settings.app_version,
    description="GitHub Trend Intelligence Platform — Local-first, open source.",
    lifespan=lifespan,
    docs_url="/docs" if settings.enable_docs else None,
    redoc_url="/redoc" if settings.enable_docs else None,
    openapi_url="/openapi.json" if settings.enable_docs else None,
)


def _reject_untrusted_request(request: Request) -> JSONResponse | None:
    """Block DNS rebinding and cross-site writes for every route, signed in or not.

    With AUTH_REQUIRED=false there is no session or CSRF token to check, so without this any
    website open in the owner's browser could modify the local instance.
    """
    path = request.url.path
    if path.startswith(_WEBHOOK_PREFIX) or path == "/api/health":
        return None  # webhooks are authenticated by their signature
    if not host_allowed(request):
        return JSONResponse(
            status_code=400,
            content={"detail": "Unknown Host header. Add this host name to ALLOWED_HOSTS to accept it."},
        )
    if request.method.upper() not in _SAFE_METHODS and not origin_allowed(request):
        return JSONResponse(status_code=403, content={"detail": "Cross-origin request rejected."})
    return None


@app.middleware("http")
async def add_security_headers(request: Request, call_next):
    response = _reject_untrusted_request(request) or await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers.setdefault(
        "Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()"
    )
    response.headers.setdefault("Cross-Origin-Resource-Policy", "same-origin")
    path = request.url.path
    if path.startswith(("/api/auth", "/api/settings/export", "/api/settings/maintenance", "/api/billing")):
        response.headers.setdefault("Cache-Control", "no-store")
    proto = request.headers.get("x-forwarded-proto", request.url.scheme).split(",")[0].strip().lower()
    if proto == "https":
        response.headers.setdefault(
            "Strict-Transport-Security", "max-age=31536000; includeSubDomains"
        )
    return response


app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "Accept", "X-CSRF-Token"],
)

app.include_router(auth.router)
app.include_router(dashboard.router)
app.include_router(trending.router)
app.include_router(intelligence.router)
app.include_router(repositories.router)
app.include_router(trends.router)
app.include_router(ideas.router)
app.include_router(collections.router)
app.include_router(digests.router)
app.include_router(billing.router)
app.include_router(settings_router.router)


@app.get("/", include_in_schema=False)
def root() -> dict:
    return {
        "app": settings.app_name,
        "version": settings.app_version,
        "status": "ok",
        "docs_url": "/docs",
        "health_url": "/api/health",
        "message": "REPORADAR API is running. Open /docs for Swagger UI or use the frontend web app (port 5173 via start-frontend.bat).",
    }


@app.get("/favicon.ico", include_in_schema=False)
def favicon() -> Response:
    return Response(status_code=204)


@app.get("/api/health")
def health() -> dict:
    return {"status": "ok", "app": settings.app_name, "version": settings.app_version}
