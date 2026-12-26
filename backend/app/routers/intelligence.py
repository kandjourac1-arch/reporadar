from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import PlainTextResponse
from app.schemas import IntelligenceReport, SavedAnalysisSummary, UserProfile
from app.services.auth import get_current_user
from app.services.billing import require_feature
from app.services.github_client import GitHubAPIError, GitHubClient, validate_repo_segment
from app.services.intelligence import (
    analyze_repository,
    get_cached_analysis,
    list_cached_analyses,
)
from app.services.repo_store import get_repository_by_full_name, upsert_repository
from app.services.security import safe_filename

router = APIRouter(prefix="/api/intelligence", tags=["Intelligence"])


@router.get("", response_model=list[SavedAnalysisSummary])
def list_saved_analyses(
    limit: int = Query(default=30, ge=1, le=100),
    _: UserProfile = Depends(get_current_user),
) -> list[SavedAnalysisSummary]:
    return list_cached_analyses(limit=limit)


@router.get("/{owner}/{name}", response_model=IntelligenceReport)
async def get_repo_intelligence(
    owner: str,
    name: str,
    refresh: bool = Query(default=False),
    use_ollama: bool = Query(default=False),
    user: UserProfile = Depends(get_current_user),
) -> IntelligenceReport:
    if use_ollama:
        require_feature("ollama_enrichment", "Ollama AI enrichment", workspace_id=user.workspace_id)
    try:
        clean_owner = validate_repo_segment(owner, "owner")
        clean_name = validate_repo_segment(name, "repository name")
    except GitHubAPIError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc

    full_name = f"{clean_owner}/{clean_name}"
    repo = get_repository_by_full_name(full_name)

    if not repo:
        try:
            async with GitHubClient() as gh:
                raw = await gh.get_repo(clean_owner, clean_name)
            upsert_repository(raw)
            repo = get_repository_by_full_name(raw["full_name"])
        except GitHubAPIError as exc:
            raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc

    if not repo:
        raise HTTPException(status_code=404, detail="Repository not found")

    if not refresh:
        cached = get_cached_analysis(repo.id)
        if cached and (not use_ollama or cached.used_ollama):
            return cached

    try:
        return await analyze_repository(repo, use_ollama=use_ollama)
    except GitHubAPIError as exc:
        cached = get_cached_analysis(repo.id)
        if cached:
            return cached
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc


@router.get("/{owner}/{name}/export/markdown", response_class=PlainTextResponse)
def export_intelligence_markdown(
    owner: str,
    name: str,
    _: UserProfile = Depends(get_current_user),
) -> PlainTextResponse:
    try:
        clean_owner = validate_repo_segment(owner, "owner")
        clean_name = validate_repo_segment(name, "repository name")
    except GitHubAPIError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc

    repo = get_repository_by_full_name(f"{clean_owner}/{clean_name}")
    if not repo:
        raise HTTPException(status_code=404, detail="Repository not found locally.")
    report = get_cached_analysis(repo.id)
    if not report:
        raise HTTPException(status_code=404, detail="No cached analysis found. Run analysis first.")

    lines = [
        f"# REPORADAR Intelligence Report: {report.repo.full_name}",
        "",
        f"- **GitHub**: {report.repo.html_url}",
        f"- **Analyzed at**: {report.analyzed_at}",
        f"- **Stars**: {report.repo.stars:,} | **Forks**: {report.repo.forks:,}",
        f"- **Viral Score**: {report.repo.viral_score.total_score if report.repo.viral_score else 'N/A'}/100",
        f"- **Ollama used**: {'Yes' if report.used_ollama else 'No (deterministic static analysis)'}",
        "",
    ]
    for key, text in report.sections.items():
        title = key.replace("_", " ").title()
        lines.extend([f"## {title}", "", text, ""])

    if report.dependencies:
        lines.extend(["## Detected Dependencies", "", ", ".join(report.dependencies), ""])

    if report.warnings:
        lines.extend(["## Warnings", ""])
        for w in report.warnings:
            lines.append(f"- {w}")
        lines.append("")

    filename = f"reporadar-{safe_filename(report.repo.full_name, fallback='report')}.md"
    return PlainTextResponse(
        content="\n".join(lines),
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "X-Content-Type-Options": "nosniff",
        },
    )
