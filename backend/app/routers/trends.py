from fastapi import APIRouter, Depends
from app.schemas import TrendItem, UserProfile
from app.services.auth import get_current_user
from app.services.repo_store import query_repositories
from app.services.trend_detector import detect_trends

router = APIRouter(prefix="/api/trends", tags=["Trends"])


@router.get("", response_model=list[TrendItem])
def get_trends(_: UserProfile = Depends(get_current_user)) -> list[TrendItem]:
    repos, _ = query_repositories(page=1, page_size=500, sort_by="stars")
    return detect_trends(repos)
