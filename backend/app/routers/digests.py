import re
from fastapi import APIRouter, HTTPException
from fastapi.responses import HTMLResponse, JSONResponse, PlainTextResponse

from app.schemas import DigestGenerateRequest, DigestResponse, SavedDigestSummary
from app.services.billing import require_feature
from app.services.digest_generator import (
    delete_saved_digest,
    generate_digest,
    get_saved_digest,
    list_saved_digests,
)

router = APIRouter(prefix="/api/digests", tags=["Digests"])


def _safe_filename(name: str) -> str:
    return re.sub(r"[^A-Za-z0-9._-]+", "_", name).strip("_") or "digest"


@router.post("/generate", response_model=DigestResponse)
async def create_digest(req: DigestGenerateRequest) -> DigestResponse:
    return await generate_digest(req)


@router.get("", response_model=list[SavedDigestSummary])
def get_digests() -> list[SavedDigestSummary]:
    return list_saved_digests()


@router.get("/{digest_id}", response_model=DigestResponse)
def get_digest(digest_id: int) -> DigestResponse:
    return get_saved_digest(digest_id)


@router.delete("/{digest_id}")
def delete_digest(digest_id: int) -> dict:
    delete_saved_digest(digest_id)
    return {"status": "ok"}


@router.get("/{digest_id}/export/{fmt}")
def export_digest(digest_id: int, fmt: str):
    clean_fmt = fmt.strip().lower()
    if clean_fmt not in ("markdown", "html", "txt", "json"):
        raise HTTPException(
            status_code=400,
            detail="Unsupported export format. Allowed: markdown, html, txt, json.",
        )
    digest = get_saved_digest(digest_id)
    base = f"reporadar-digest-{_safe_filename(digest.title)}"

    if clean_fmt == "markdown":
        return PlainTextResponse(
            content=digest.markdown,
            headers={"Content-Disposition": f'attachment; filename="{base}.md"'},
        )
    if clean_fmt == "html":
        require_feature("html_newsletter", "HTML newsletter export")
        return HTMLResponse(
            content=digest.html,
            headers={"Content-Disposition": f'attachment; filename="{base}.html"'},
        )
    if clean_fmt == "txt":
        parts = [
            f"=== X / TWITTER THREAD ({len(digest.x_thread)} posts) ===",
            "",
            "\n\n".join(digest.x_thread),
        ]
        if digest.linkedin_post:
            parts.extend(["", "=== LINKEDIN POST ===", "", digest.linkedin_post])
        return PlainTextResponse(
            content="\n".join(parts),
            headers={"Content-Disposition": f'attachment; filename="{base}-social.txt"'},
        )
    return JSONResponse(
        content=digest.model_dump(),
        headers={"Content-Disposition": f'attachment; filename="{base}.json"'},
    )
