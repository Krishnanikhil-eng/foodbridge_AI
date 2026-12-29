from dataclasses import dataclass

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from supabase import Client, create_client
from supabase.client import ClientOptions

from app.config import settings
from app.database import get_supabase_client

_bearer_scheme = HTTPBearer(auto_error=False)


@dataclass
class AuthenticatedContext:
    """Verified Supabase user identity paired with a user-scoped RLS client."""

    user_id: str
    email: str | None
    access_token: str
    supabase: Client


def get_current_user_context(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer_scheme),
) -> AuthenticatedContext:
    """Verify the Bearer JWT with Supabase Auth and return a user-scoped client.

    The returned client sends the user's JWT so PostgreSQL RLS policies apply.
    """
    if credentials is None or credentials.scheme.lower() != "bearer" or not credentials.credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing or invalid Authorization header.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    token = credentials.credentials
    base_client = get_supabase_client()
    if base_client is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Supabase is not configured on the backend.",
        )

    try:
        user_response = base_client.auth.get_user(token)
        user = getattr(user_response, "user", None)
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired authentication token.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    if user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired authentication token.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    # Create a request-scoped client carrying the user's JWT so RLS enforces auth.uid() = user_id.
    options = ClientOptions(headers={"Authorization": f"Bearer {token}"})
    user_client = create_client(settings.supabase_url, settings.supabase_key, options=options)

    return AuthenticatedContext(
        user_id=str(user.id),
        email=getattr(user, "email", None),
        access_token=token,
        supabase=user_client,
    )
