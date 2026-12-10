from datetime import datetime, timezone

from sqlalchemy import DateTime, ForeignKey, Index, Integer, String, Text, text
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base


class Resume(Base):
    __tablename__ = "resumes"
    __table_args__ = (
        Index("uq_resumes_active_sample_user", "user_id", unique=True,
              sqlite_where=text("is_sample = 1 AND deleted_at IS NULL"),
              postgresql_where=text("is_sample = 1 AND deleted_at IS NULL")),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    filename: Mapped[str] = mapped_column(String(255))
    is_sample: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    stored_path: Mapped[str] = mapped_column(String(512), default="")  # uploads 下相对文件名
    raw_text: Mapped[str] = mapped_column(Text, default="")
    profile_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime, default=lambda: datetime.now(timezone.utc)
    )
