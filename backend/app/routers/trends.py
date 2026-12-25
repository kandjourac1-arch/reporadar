from fastapi import APIRouter
from app.schemas import TrendItem
from app.services.repo_store import query_repositories
from app.services.trend_detector import detect_trends

router = APIRouter(prefix="/api/trends", tags=["Trends"])


@router.get("", response_model=list[TrendItem])
def get_trends() -> list[TrendItem]:
    repos, _ = query_repositories(page=1, page_size=500, sort_by="stars")
    return detect_trends(repos)
