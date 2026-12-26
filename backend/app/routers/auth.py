from fastapi import APIRouter, Depends, Request

from app.config import settings
from app.schemas import AuthLoginRequest, AuthRegisterRequest, AuthTokenResponse, UserProfile
from app.services.auth import authenticate_user, get_current_user, register_user
from app.services.security import auth_login_limiter, auth_register_limiter, get_client_ip

router = APIRouter(prefix="/api/auth", tags=["Authentication"])


@router.get("/status")
def auth_status() -> dict:
    return {
        "auth_required": settings.auth_required,
        "token_ttl_hours": settings.auth_token_ttl_hours,
    }


@router.post("/register", response_model=AuthTokenResponse, status_code=201)
def register(req: AuthRegisterRequest, request: Request) -> AuthTokenResponse:
    ip = get_client_ip(request)
    auth_register_limiter.check(f"reg:{ip}", "Too many registration attempts. Please try again later.")
    return register_user(req.email, req.password)


@router.post("/login", response_model=AuthTokenResponse)
def login(req: AuthLoginRequest, request: Request) -> AuthTokenResponse:
    ip = get_client_ip(request)
    email_key = req.email.strip().lower()[:160]
    auth_login_limiter.check(f"login_ip:{ip}", "Too many sign-in attempts. Please wait and try again.")
    auth_login_limiter.check(
        f"login_id:{ip}:{email_key}", "Too many sign-in attempts for this account. Please wait and try again."
    )
    return authenticate_user(req.email, req.password)


@router.get("/me", response_model=UserProfile)
def me(user: UserProfile = Depends(get_current_user)) -> UserProfile:
    return user
