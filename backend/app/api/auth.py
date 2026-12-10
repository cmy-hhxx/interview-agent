from fastapi import APIRouter, Depends

from app.api.deps import get_current_user
from app.models import User
from app.schemas.auth import UserOut

router = APIRouter(prefix="/api/auth", tags=["auth"])


def _user_out(user: User) -> UserOut:
    return UserOut(
        id=user.id,
        username=user.username,
        created_at=user.created_at,
        is_admin=bool(user.is_admin),
        platform_quota=int(user.platform_quota or 0),
        feishu_bound=bool((user.feishu_open_id or "").strip()),
        feishu_name=(user.feishu_name or "").strip(),
    )


@router.get("/me", response_model=UserOut)
def me(current_user: User = Depends(get_current_user)) -> UserOut:
    return _user_out(current_user)
