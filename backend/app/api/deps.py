from fastapi import Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import settings
from app.db import get_db
from app.models import User

SUPER_ADMIN_USERNAME = "admin"


def super_admin(db: Session) -> User:
    """The single local operator: there is no login, every request is the super admin.

    Uses the first admin account, promotes the oldest account when none is an
    admin yet, and creates one on an empty database.
    """

    user = db.scalar(select(User).where(User.is_admin == 1).order_by(User.id))
    if user is None:
        user = db.scalar(select(User).order_by(User.id))
    changed = False
    if user is None:
        user = User(
            username=SUPER_ADMIN_USERNAME,
            password_hash="!",
            is_admin=1,
            platform_quota=int(settings.default_platform_quota),
        )
        db.add(user)
        changed = True
    else:
        if not int(user.is_admin or 0):
            user.is_admin = 1
            changed = True
        if int(user.is_disabled or 0):
            user.is_disabled = 0
            changed = True
    if changed:
        db.commit()
        db.refresh(user)
    return user


def get_current_user(db: Session = Depends(get_db)) -> User:
    return super_admin(db)


def require_admin(current_user: User = Depends(get_current_user)) -> User:
    return current_user


def authenticate_token(db: Session, token: str = "") -> User:
    """WebSocket entry point; the token is ignored, the operator is the super admin."""

    return super_admin(db)
