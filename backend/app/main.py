import asyncio
from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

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
    settings as settings_router,
    trending,
    trends,
)
from app.services.scheduler import auto_sync_loop


@asynccontextmanager
async def lifespan(_: FastAPI):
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
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router)
app.include_router(dashboard.router)
app.include_router(trending.router)
app.include_router(intelligence.router)
app.include_router(trends.router)
app.include_router(ideas.router)
app.include_router(collections.router)
app.include_router(digests.router)
app.include_router(billing.router)
app.include_router(settings_router.router)


@app.get("/api/health")
def health() -> dict:
    return {"status": "ok", "app": settings.app_name, "version": settings.app_version}
