from fastapi import APIRouter, Depends

from app.config import settings
from app.schemas import AuthLoginRequest, AuthRegisterRequest, AuthTokenResponse, UserProfile
from app.services.auth import authenticate_user, get_current_user, register_user

router = APIRouter(prefix="/api/auth", tags=["Authentication"])


@router.get("/status")
def auth_status() -> dict:
    return {
        "auth_required": settings.auth_required,
        "token_ttl_hours": settings.auth_token_ttl_hours,
    }


@router.post("/register", response_model=AuthTokenResponse, status_code=201)
def register(req: AuthRegisterRequest) -> AuthTokenResponse:
    return register_user(req.email, req.password)


@router.post("/login", response_model=AuthTokenResponse)
def login(req: AuthLoginRequest) -> AuthTokenResponse:
    return authenticate_user(req.email, req.password)


@router.get("/me", response_model=UserProfile)
def me(user: UserProfile = Depends(get_current_user)) -> UserProfile:
    return user
