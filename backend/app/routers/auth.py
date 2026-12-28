from fastapi import APIRouter, Depends, Request, Response

from app.config import settings
from app.schemas import (
    AuthLoginRequest,
    AuthSetupRequest,
    AuthTokenResponse,
    ChangePasswordRequest,
    UserProfile,
)
from app.services.auth import (
    authenticate_user,
    change_password,
    clear_auth_cookies,
    get_current_user,
    get_optional_user,
    require_csrf_for_cookie,
    revoke_current_session,
    set_auth_cookies,
    setup_owner,
    setup_required,
)
from app.services.security import auth_login_limiter, auth_setup_limiter, get_client_ip

router = APIRouter(prefix="/api/auth", tags=["Authentication"])


@router.get("/status")
def auth_status(request: Request) -> dict:
    user = None
    try:
        user = get_optional_user(request)
    except Exception:
        user = None
    return {
        "auth_required": settings.auth_required,
        "setup_required": setup_required(),
        "authenticated": user is not None,
        "token_ttl_hours": settings.auth_token_ttl_hours,
    }


@router.post("/setup", response_model=AuthTokenResponse, status_code=201)
def initial_setup(req: AuthSetupRequest, request: Request, response: Response) -> AuthTokenResponse:
    ip = get_client_ip(request)
    auth_setup_limiter.check(f"setup:{ip}", "Too many setup attempts. Please try again later.")
    result = setup_owner(req.email, req.password, request)
    set_auth_cookies(response, request, result.access_token)
    return result


@router.post("/login", response_model=AuthTokenResponse)
def login(req: AuthLoginRequest, request: Request, response: Response) -> AuthTokenResponse:
    ip = get_client_ip(request)
    email_key = req.email.strip().lower()[:160]
    auth_login_limiter.check(f"login_ip:{ip}", "Too many sign-in attempts. Please wait and try again.")
    auth_login_limiter.check(
        f"login_id:{ip}:{email_key}",
        "Too many sign-in attempts for this account. Please wait and try again.",
    )
    result = authenticate_user(req.email, req.password, request)
    set_auth_cookies(response, request, result.access_token)
    return result


@router.post("/logout")
def logout(request: Request, response: Response) -> dict:
    require_csrf_for_cookie(request)
    revoke_current_session(request)
    clear_auth_cookies(response, request)
    return {"status": "ok"}


@router.post("/change-password")
def update_password(
    req: ChangePasswordRequest,
    request: Request,
    user: UserProfile = Depends(get_current_user),
) -> dict:
    change_password(user, req.current_password, req.new_password, request)
    return {"status": "ok"}


@router.get("/me", response_model=UserProfile)
def me(user: UserProfile = Depends(get_current_user)) -> UserProfile:
    return user
