from fastapi import APIRouter, Depends, HTTPException, Request
from app.schemas import IdeaGenerateRequest, IdeaProposal, UserProfile
from app.services.auth import get_current_user
from app.services.billing import require_feature
from app.services.idea_generator import generate_ideas
from app.services.repo_store import get_repository_by_full_name
from app.services.security import external_api_limiter, get_client_ip

router = APIRouter(prefix="/api/ideas", tags=["Ideas"])


@router.post("/generate", response_model=list[IdeaProposal])
async def create_ideas(
    req: IdeaGenerateRequest,
    request: Request,
    _: UserProfile = Depends(get_current_user),
) -> list[IdeaProposal]:
    external_api_limiter.check(
        f"ideas:{get_client_ip(request)}",
        "Too many idea generation requests. Please wait before retrying.",
    )
    if req.use_ollama:
        require_feature("ollama_enrichment", "Ollama AI enrichment")
    repos = []
    seen_ids: set[int] = set()
    for full_name in req.repo_full_names:
        repo = get_repository_by_full_name(full_name)
        if repo and repo.id not in seen_ids:
            repos.append(repo)
            seen_ids.add(repo.id)

    if not repos:
        raise HTTPException(
            status_code=404,
            detail="None of the requested repositories were found locally. Sync or analyze them first.",
        )

    return await generate_ideas(repos, use_ollama=req.use_ollama)
