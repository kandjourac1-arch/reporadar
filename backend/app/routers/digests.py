from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import HTMLResponse, JSONResponse, PlainTextResponse

from app.schemas import DigestGenerateRequest, DigestResponse, SavedDigestSummary, UserProfile
from app.services.auth import get_current_user
from app.services.billing import require_feature
from app.services.digest_generator import (
    delete_saved_digest,
    generate_digest,
    get_saved_digest,
    list_saved_digests,
)
from app.services.security import safe_filename

router = APIRouter(prefix="/api/digests", tags=["Digests"])


@router.post("/generate", response_model=DigestResponse)
async def create_digest(
    req: DigestGenerateRequest,
    user: UserProfile = Depends(get_current_user),
) -> DigestResponse:
    return await generate_digest(req, workspace_id=user.workspace_id)


@router.get("", response_model=list[SavedDigestSummary])
def get_digests(user: UserProfile = Depends(get_current_user)) -> list[SavedDigestSummary]:
    return list_saved_digests(workspace_id=user.workspace_id)


@router.get("/{digest_id}", response_model=DigestResponse)
def get_digest(
    digest_id: int,
    user: UserProfile = Depends(get_current_user),
) -> DigestResponse:
    return get_saved_digest(digest_id, workspace_id=user.workspace_id)


@router.delete("/{digest_id}")
def delete_digest(
    digest_id: int,
    user: UserProfile = Depends(get_current_user),
) -> dict:
    delete_saved_digest(digest_id, workspace_id=user.workspace_id)
    return {"status": "ok"}


@router.get("/{digest_id}/export/{fmt}")
def export_digest(
    digest_id: int,
    fmt: str,
    user: UserProfile = Depends(get_current_user),
):
    clean_fmt = fmt.strip().lower()
    if clean_fmt not in ("markdown", "html", "txt", "json"):
        raise HTTPException(
            status_code=400,
            detail="Unsupported export format. Allowed: markdown, html, txt, json.",
        )
    digest = get_saved_digest(digest_id, workspace_id=user.workspace_id)
    base = f"reporadar-digest-{safe_filename(digest.title, fallback='digest')}"

    if clean_fmt == "markdown":
        return PlainTextResponse(
            content=digest.markdown,
            headers={
                "Content-Disposition": f'attachment; filename="{base}.md"',
                "X-Content-Type-Options": "nosniff",
            },
        )
    if clean_fmt == "html":
        require_feature("html_newsletter", "HTML newsletter export", workspace_id=user.workspace_id)
        return HTMLResponse(
            content=digest.html,
            headers={
                "Content-Disposition": f'attachment; filename="{base}.html"',
                "Content-Security-Policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'",
                "X-Content-Type-Options": "nosniff",
            },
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
            headers={
                "Content-Disposition": f'attachment; filename="{base}-social.txt"',
                "X-Content-Type-Options": "nosniff",
            },
        )
    return JSONResponse(
        content=digest.model_dump(),
        headers={
            "Content-Disposition": f'attachment; filename="{base}.json"',
            "X-Content-Type-Options": "nosniff",
        },
    )
