from fastapi import Depends, HTTPException, Request, Security
from app.core.auth_cookie import COOKIE_NAME, bearer_allowed, enforce_csrf
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from sqlalchemy.orm import Session
from typing import Optional
from app.database.session import get_db
from app.models.user_model import User
from app.core.security import decode_access_token

# auto_error=False so a missing Authorization header is 401 (unauthenticated),
# not FastAPI HTTPBearer's default 403.
security = HTTPBearer(auto_error=False)


def is_token_version_current(payload: dict, user: User) -> bool:
    return payload.get("token_version") == user.token_version


def _get_user(
    request: Request,
    credentials: Optional[HTTPAuthorizationCredentials],
    db: Session,
    allow_password_change: bool,
) -> User:
    """
    Dependency to extract user from JWT token.
    The HttpOnly session cookie wins; a Bearer header is accepted only when
    AUTH_ALLOW_BEARER is on. Validates the token and retrieves user from DB.
    """
    cookie_token = request.cookies.get(COOKIE_NAME)
    if cookie_token:
        enforce_csrf(request)
        token = cookie_token
    elif credentials is not None and bearer_allowed():
        token = credentials.credentials
    else:
        raise HTTPException(status_code=401, detail="Not authenticated")

    payload = decode_access_token(token)
    email = payload.get("sub")
    if email is None:
        raise HTTPException(status_code=401, detail="Invalid token payload")

    user = db.query(User).filter(
        User.email == email,
        User.is_active == True
    ).first()
    if user is None:
        raise HTTPException(status_code=401, detail="User not found")
    if not is_token_version_current(payload, user):
        raise HTTPException(status_code=401, detail="Token has been invalidated")
    if user.change_password and not allow_password_change:
        raise HTTPException(status_code=403, detail="Password change required")

    return user


def get_current_user(
    request: Request,
    credentials: Optional[HTTPAuthorizationCredentials] = Security(security),
    db: Session = Depends(get_db),
) -> User:
    """Authenticate a user who has completed any required password change."""
    return _get_user(request, credentials, db, allow_password_change=False)


def get_current_user_for_password_change(
    request: Request,
    credentials: Optional[HTTPAuthorizationCredentials] = Security(security),
    db: Session = Depends(get_db),
) -> User:
    """Authenticate a user only for the required password-change flow."""
    return _get_user(request, credentials, db, allow_password_change=True)


def require_admin(user: User = Depends(get_current_user)):
    """
    Dependency to restrict access to Superadmin role only.
    """
    if user.role != "Superadmin":
        raise HTTPException(status_code=403, detail="Admin only access")
    return user
