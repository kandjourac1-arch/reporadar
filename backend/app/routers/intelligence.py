from fastapi import APIRouter, Depends, HTTPException, Query, Request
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
from app.services.repo_store import (
    get_repository_by_full_name,
    get_repository_by_id,
    upsert_repository,
)
from app.services.security import (
    escape_md_text,
    external_api_limiter,
    get_client_ip,
    safe_filename,
    sanitize_http_url,
)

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
    request: Request,
    refresh: bool = Query(default=False),
    use_ollama: bool = Query(default=False),
    _: UserProfile = Depends(get_current_user),
) -> IntelligenceReport:
    if refresh or use_ollama:
        external_api_limiter.check(
            f"intelligence:{get_client_ip(request)}",
            "Too many intelligence refresh requests. Please wait before retrying.",
        )
    if use_ollama:
        require_feature("ollama_enrichment", "Ollama AI enrichment")
    try:
        clean_owner = validate_repo_segment(owner, "owner")
        clean_name = validate_repo_segment(name, "repository name")
    except GitHubAPIError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc

    full_name = f"{clean_owner}/{clean_name}"
    repo = get_repository_by_full_name(full_name)

    def saved_report_or_raise(exc: GitHubAPIError) -> IntelligenceReport:
        saved = get_cached_analysis(repo.id) if repo else None
        if saved is None:
            raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
        saved.warnings.insert(
            0, f"Refresh failed, showing the report saved on {saved.analyzed_at[:10]}: {exc}"
        )
        return saved

    if not repo or refresh:
        try:
            async with GitHubClient() as gh:
                raw = await gh.get_repo(clean_owner, clean_name)
            repo = get_repository_by_id(upsert_repository(raw))
        except GitHubAPIError as exc:
            return saved_report_or_raise(exc)

    if not repo:
        raise HTTPException(status_code=404, detail="Repository not found")

    if not refresh:
        cached = get_cached_analysis(repo.id)
        if cached and (not use_ollama or cached.used_ollama):
            return cached

    try:
        return await analyze_repository(repo, use_ollama=use_ollama)
    except GitHubAPIError as exc:
        return saved_report_or_raise(exc)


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

    safe_url = sanitize_http_url(report.repo.html_url)
    lines = [
        f"# REPORADAR Intelligence Report: {escape_md_text(report.repo.full_name)}",
        "",
        f"- **GitHub**: {safe_url or 'N/A'}",
        f"- **Analyzed at**: {escape_md_text(report.analyzed_at)}",
        f"- **Stars**: {report.repo.stars:,} | **Forks**: {report.repo.forks:,}",
        f"- **Viral Score**: {report.repo.viral_score.total_score if report.repo.viral_score else 'N/A'}/100",
        f"- **Ollama used**: {'Yes' if report.used_ollama else 'No (deterministic static analysis)'}",
        "",
    ]
    for key, text in report.sections.items():
        title = escape_md_text(key.replace("_", " ").title())
        lines.extend([f"## {title}", "", escape_md_text(text), ""])

    if report.dependencies:
        safe_deps = ", ".join(escape_md_text(dep) for dep in report.dependencies)
        lines.extend(["## Detected Dependencies", "", safe_deps, ""])

    if report.warnings:
        lines.extend(["## Warnings", ""])
        for warning in report.warnings:
            lines.append(f"- {escape_md_text(warning)}")
        lines.append("")

    filename = f"reporadar-{safe_filename(report.repo.full_name, fallback='report')}.md"
    return PlainTextResponse(
        content="\n".join(lines),
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "X-Content-Type-Options": "nosniff",
        },
    )
