import csv
import io
import re
import sqlite3
from fastapi import APIRouter, HTTPException
from fastapi.responses import JSONResponse, PlainTextResponse, Response
from app.db import get_db
from app.schemas import CollectionCreate, CollectionItemAdd, CollectionItemView, CollectionView
from app.services.billing import require_feature, require_limit
from app.services.repo_store import get_repositories_by_ids, get_repository_by_id, utc_now_iso

router = APIRouter(prefix="/api/collections", tags=["Collections"])


def _safe_filename(name: str) -> str:
    return re.sub(r"[^A-Za-z0-9._-]+", "_", name).strip("_") or "collection"


@router.get("", response_model=list[CollectionView])
def list_collections() -> list[CollectionView]:
    with get_db() as conn:
        cols = conn.execute("SELECT * FROM collections ORDER BY id DESC").fetchall()
        all_item_rows = conn.execute(
            "SELECT collection_id, repo_id, notes, added_at FROM collection_items ORDER BY added_at DESC, id DESC"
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


@router.post("", response_model=CollectionView, status_code=201)
def create_collection(req: CollectionCreate) -> CollectionView:
    now = utc_now_iso()
    with get_db() as conn:
        count = int(conn.execute("SELECT COUNT(*) FROM collections").fetchone()[0])
    require_limit("max_collections", count, attempted_add=1)
    try:
        with get_db() as conn:
            cur = conn.execute(
                "INSERT INTO collections (name, description, created_at) VALUES (?, ?, ?)",
                (req.name, req.description, now),
            )
            cid = int(cur.lastrowid)
    except sqlite3.IntegrityError as exc:
        raise HTTPException(status_code=409, detail="Collection with this name already exists.") from exc

    return CollectionView(id=cid, name=req.name, description=req.description, created_at=now, items=[])


@router.delete("/{collection_id}")
def delete_collection(collection_id: int) -> dict:
    with get_db() as conn:
        cur = conn.execute("DELETE FROM collections WHERE id = ?", (collection_id,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Collection not found")
    return {"status": "ok"}


@router.post("/{collection_id}/items", status_code=201)
def add_item(collection_id: int, req: CollectionItemAdd) -> dict:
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
            ON CONFLICT(collection_id, repo_id) DO UPDATE SET notes = excluded.notes
            """,
            (collection_id, req.repo_id, req.notes.strip(), now),
        )
    return {"status": "ok"}


@router.delete("/{collection_id}/items/{repo_id}")
def remove_item(collection_id: int, repo_id: int) -> dict:
    with get_db() as conn:
        col = conn.execute("SELECT id FROM collections WHERE id = ?", (collection_id,)).fetchone()
        if not col:
            raise HTTPException(status_code=404, detail="Collection not found")
        conn.execute(
            "DELETE FROM collection_items WHERE collection_id = ? AND repo_id = ?",
            (collection_id, repo_id),
        )
    return {"status": "ok"}


def _get_collection_or_404(collection_id: int) -> CollectionView:
    for col in list_collections():
        if col.id == collection_id:
            return col
    raise HTTPException(status_code=404, detail="Collection not found")


@router.get("/{collection_id}/export/markdown", response_class=PlainTextResponse)
def export_markdown(collection_id: int) -> PlainTextResponse:
    col = _get_collection_or_404(collection_id)
    lines = [f"# {col.name}", ""]
    if col.description:
        lines.extend([col.description, ""])
    lines.extend([f"Exported from REPORADAR ({len(col.items)} repositories).", ""])
    for item in col.items:
        r = item.repo
        score = r.viral_score.total_score if r.viral_score else 0
        prov = " (provisional)" if (r.viral_score and r.viral_score.is_provisional) else ""
        lines.append(f"## [{r.full_name}]({r.html_url})")
        lines.append(
            f"- **Stars**: {r.stars:,} | **Forks**: {r.forks:,} | **Viral Score**: {score}/100{prov}"
        )
        lines.append(f"- **Language**: {r.language or 'N/A'} | **License**: {r.license_name or 'N/A'}")
        if r.description:
            lines.append(f"- **Description**: {r.description}")
        if item.notes:
            lines.append(f"- **Notes**: {item.notes}")
        lines.append("")
    filename = f"reporadar-{_safe_filename(col.name)}.md"
    return PlainTextResponse(
        content="\n".join(lines),
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/{collection_id}/export/json")
def export_json(collection_id: int) -> JSONResponse:
    col = _get_collection_or_404(collection_id)
    filename = f"reporadar-{_safe_filename(col.name)}.json"
    return JSONResponse(
        content=col.model_dump(),
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


def _csv_safe(value: object) -> str:
    text = "" if value is None else str(value)
    # Mitigate CSV formula injection in spreadsheet tools
    if text and text[0] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + text
    return text


@router.get("/{collection_id}/export/csv")
def export_csv(collection_id: int) -> Response:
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
                _csv_safe(r.full_name),
                _csv_safe(r.language or ""),
                r.stars,
                r.forks,
                r.open_issues,
                r.viral_score.total_score if r.viral_score else "",
                r.viral_score.is_provisional if r.viral_score else "",
                _csv_safe(r.license_name or ""),
                _csv_safe(r.html_url),
                _csv_safe(item.notes),
                _csv_safe(item.added_at),
            ]
        )
    filename = f"reporadar-{_safe_filename(col.name)}.csv"
    return Response(
        content=buf.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
