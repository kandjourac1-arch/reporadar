import csv
import io
import sqlite3

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse, PlainTextResponse, Response

from app.config import settings
from app.db import get_db
from app.schemas import (
    CollectionCreate,
    CollectionItemAdd,
    CollectionItemView,
    CollectionView,
    UserProfile,
)
from app.services.auth import get_current_user
from app.services.billing import get_effective_entitlements, get_effective_plan_key, require_feature
from app.services.repo_store import get_repositories_by_ids, get_repository_by_id, utc_now_iso
from app.services.security import csv_safe, escape_md_text, safe_filename, sanitize_http_url

router = APIRouter(prefix="/api/collections", tags=["Collections"])


def _list_collections() -> list[CollectionView]:
    with get_db() as conn:
        cols = conn.execute("SELECT * FROM collections ORDER BY id DESC").fetchall()
        if not cols:
            return []
        col_ids = [int(c["id"]) for c in cols]
        placeholders = ",".join("?" for _ in col_ids)
        all_item_rows = conn.execute(
            f"""
            SELECT collection_id, repo_id, notes, added_at
            FROM collection_items
            WHERE collection_id IN ({placeholders})
            ORDER BY added_at DESC, id DESC
            """,
            col_ids,
        ).fetchall()

    repo_ids = [int(r["repo_id"]) for r in all_item_rows]
    repos_map = get_repositories_by_ids(repo_ids)

    items_by_col: dict[int, list[CollectionItemView]] = {}
    for r in all_item_rows:
        repo = repos_map.get(int(r["repo_id"]))
        if repo:
            items_by_col.setdefault(int(r["collection_id"]), []).append(
                CollectionItemView(repo=repo, notes=r["notes"], added_at=r["added_at"])
            )

    return [
        CollectionView(
            id=int(c["id"]),
            name=c["name"],
            description=c["description"],
            created_at=c["created_at"],
            items=items_by_col.get(int(c["id"]), []),
        )
        for c in cols
    ]


def _get_collection_or_404(collection_id: int) -> CollectionView:
    for col in _list_collections():
        if col.id == collection_id:
            return col
    raise HTTPException(status_code=404, detail="Collection not found")


@router.get("", response_model=list[CollectionView])
def list_collections(_: UserProfile = Depends(get_current_user)) -> list[CollectionView]:
    return _list_collections()


@router.post("", response_model=CollectionView, status_code=201)
def create_collection(
    req: CollectionCreate,
    _: UserProfile = Depends(get_current_user),
) -> CollectionView:
    now = utc_now_iso()
    _, limits = get_effective_entitlements()
    plan_key = get_effective_plan_key()
    try:
        with get_db() as conn:
            conn.execute("BEGIN IMMEDIATE")
            count = int(conn.execute("SELECT COUNT(*) FROM collections").fetchone()[0])
            if settings.enforce_plans and count + 1 > limits.max_collections:
                raise HTTPException(
                    status_code=402,
                    detail=(
                        f"Plan limit reached ({count}/{limits.max_collections} for 'max_collections' on {plan_key.title()} plan). "
                        "Activate Pro in Plans & Billing to increase limits."
                    ),
                )
            cur = conn.execute(
                "INSERT INTO collections (name, description, created_at) VALUES (?, ?, ?)",
                (req.name, req.description, now),
            )
            cid = int(cur.lastrowid)
    except sqlite3.IntegrityError as exc:
        raise HTTPException(status_code=409, detail="Collection with this name already exists.") from exc

    return CollectionView(id=cid, name=req.name, description=req.description, created_at=now, items=[])


@router.delete("/{collection_id}")
def delete_collection(
    collection_id: int,
    _: UserProfile = Depends(get_current_user),
) -> dict:
    with get_db() as conn:
        cur = conn.execute("DELETE FROM collections WHERE id = ?", (collection_id,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Collection not found")
    return {"status": "ok"}


@router.post("/{collection_id}/items", status_code=201)
def add_item(
    collection_id: int,
    req: CollectionItemAdd,
    _: UserProfile = Depends(get_current_user),
) -> dict:
    repo = get_repository_by_id(req.repo_id)
    if not repo:
        raise HTTPException(status_code=404, detail="Repository not found")
    now = utc_now_iso()
    with get_db() as conn:
        col = conn.execute("SELECT id FROM collections WHERE id = ?", (collection_id,)).fetchone()
        if not col:
            raise HTTPException(status_code=404, detail="Collection not found")
        conn.execute(
            """
            INSERT INTO collection_items (collection_id, repo_id, notes, added_at)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(collection_id, repo_id) DO UPDATE SET
                notes = CASE WHEN excluded.notes = '' THEN notes ELSE excluded.notes END
            """,
            (collection_id, req.repo_id, req.notes.strip(), now),
        )
    return {"status": "ok"}


@router.delete("/{collection_id}/items/{repo_id}")
def remove_item(
    collection_id: int,
    repo_id: int,
    _: UserProfile = Depends(get_current_user),
) -> dict:
    with get_db() as conn:
        col = conn.execute("SELECT id FROM collections WHERE id = ?", (collection_id,)).fetchone()
        if not col:
            raise HTTPException(status_code=404, detail="Collection not found")
        conn.execute(
            "DELETE FROM collection_items WHERE collection_id = ? AND repo_id = ?",
            (collection_id, repo_id),
        )
    return {"status": "ok"}


@router.get("/{collection_id}/export/markdown", response_class=PlainTextResponse)
def export_markdown(
    collection_id: int,
    _: UserProfile = Depends(get_current_user),
) -> PlainTextResponse:
    col = _get_collection_or_404(collection_id)
    lines = [f"# {escape_md_text(col.name)}", ""]
    if col.description:
        lines.extend([escape_md_text(col.description), ""])
    lines.extend([f"Exported from REPORADAR ({len(col.items)} repositories).", ""])
    for item in col.items:
        r = item.repo
        score = r.viral_score.total_score if r.viral_score else 0
        prov = " (provisional)" if (r.viral_score and r.viral_score.is_provisional) else ""
        safe_url = sanitize_http_url(r.html_url)
        label = escape_md_text(r.full_name)
        lines.append(f"## [{label}]({safe_url})" if safe_url else f"## {label}")
        lines.append(
            f"- **Stars**: {r.stars:,} | **Forks**: {r.forks:,} | **Viral Score**: {score}/100{prov}"
        )
        safe_language = escape_md_text(r.language or "N/A")
        safe_license = escape_md_text(r.license_name or "N/A")
        lines.append(f"- **Language**: {safe_language} | **License**: {safe_license}")
        if r.description:
            lines.append(f"- **Description**: {escape_md_text(r.description)}")
        if item.notes:
            lines.append(f"- **Notes**: {escape_md_text(item.notes)}")
        lines.append("")
    filename = f"reporadar-{safe_filename(col.name, fallback='collection')}.md"
    return PlainTextResponse(
        content="\n".join(lines),
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.get("/{collection_id}/export/json")
def export_json(
    collection_id: int,
    _: UserProfile = Depends(get_current_user),
) -> JSONResponse:
    col = _get_collection_or_404(collection_id)
    filename = f"reporadar-{safe_filename(col.name, fallback='collection')}.json"
    return JSONResponse(
        content=col.model_dump(),
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.get("/{collection_id}/export/csv")
def export_csv(
    collection_id: int,
    _: UserProfile = Depends(get_current_user),
) -> Response:
    require_feature("csv_export", "CSV collection export")
    col = _get_collection_or_404(collection_id)
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(
        [
            "full_name",
            "language",
            "stars",
            "forks",
            "open_issues",
            "viral_score",
            "is_provisional",
            "license",
            "html_url",
            "notes",
            "added_at",
        ]
    )
    for item in col.items:
        r = item.repo
        writer.writerow(
            [
                csv_safe(r.full_name),
                csv_safe(r.language or ""),
                r.stars,
                r.forks,
                r.open_issues,
                r.viral_score.total_score if r.viral_score else "",
                r.viral_score.is_provisional if r.viral_score else "",
                csv_safe(r.license_name or ""),
                csv_safe(sanitize_http_url(r.html_url) or ""),
                csv_safe(item.notes),
                csv_safe(item.added_at),
            ]
        )
    filename = f"reporadar-{safe_filename(col.name, fallback='collection')}.csv"
    return Response(
        content=buf.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "X-Content-Type-Options": "nosniff",
        },
    )
