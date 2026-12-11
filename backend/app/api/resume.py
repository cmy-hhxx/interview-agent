import json
import logging
from datetime import datetime, timezone
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.db import get_db
from app.models import Resume, User
from app.schemas.resume import ResumeOut

router = APIRouter(prefix="/api/resume", tags=["resume"])

UPLOAD_DIR = Path(__file__).resolve().parents[2] / "data" / "uploads"


def _to_out(r: Resume) -> ResumeOut:
    stored = (getattr(r, "stored_path", None) or "").strip()
    has_file = bool(stored) and (UPLOAD_DIR / Path(stored).name).is_file()
    return ResumeOut(
        id=r.id,
        filename=r.filename,
        profile=json.loads(r.profile_json) if r.profile_json else None,
        has_file=has_file,
        created_at=r.created_at,
    )


def _get_owned_resume(db: Session, resume_id: int, user_id: int) -> Resume:
    resume = db.get(Resume, resume_id)
    if resume is None or resume.user_id != user_id or resume.deleted_at is not None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="简历不存在")
    return resume


@router.get("", response_model=list[ResumeOut])
def list_resumes(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[ResumeOut]:
    resumes = db.scalars(
        select(Resume)
        .where(Resume.user_id == current_user.id, Resume.deleted_at.is_(None))
        .order_by(Resume.created_at.desc())
    ).all()
    return [_to_out(r) for r in resumes]


@router.get("/{resume_id}", response_model=ResumeOut)
def get_resume(
    resume_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ResumeOut:
    return _to_out(_get_owned_resume(db, resume_id, current_user.id))


@router.delete("/{resume_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_resume(
    resume_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> None:
    resume = _get_owned_resume(db, resume_id, current_user.id)
    from app.models import InterviewSession

    used = db.scalars(
        select(InterviewSession.id).where(InterviewSession.resume_id == resume_id).limit(1)
    ).first()
    if used is not None:
        resume.deleted_at = datetime.now(timezone.utc)
        db.commit()
        return
    stored = (getattr(resume, "stored_path", None) or "").strip()
    db.delete(resume)
    db.commit()
    if stored:
        try:
            (UPLOAD_DIR / Path(stored).name).unlink(missing_ok=True)
        except OSError:
            logging.getLogger(__name__).warning("resume file cleanup failed after deletion")
