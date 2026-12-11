"""面试会话 checkpoint：仅本地文件落盘。"""
from __future__ import annotations

import json
import logging
from datetime import datetime, timezone
from pathlib import Path

from app.observability.safe_files import mkdir_soft, write_text_soft

logger = logging.getLogger(__name__)

_CHECKPOINT_DIR = Path(__file__).resolve().parents[2] / "logs" / "session_checkpoint"


def _file_path(session_id: int) -> Path:
    mkdir_soft(_CHECKPOINT_DIR)
    return _CHECKPOINT_DIR / f"{session_id}.json"


def save_checkpoint(session_id: int, payload: dict) -> int:
    """写入会话快照，返回递增 seq。"""
    prev = _load_file(session_id)
    seq = int((prev or {}).get("seq", 0)) + 1
    data = {
        **payload,
        "saved_at": datetime.now(timezone.utc).isoformat(),
        "seq": seq,
    }
    if not write_text_soft(_file_path(session_id), json.dumps(data, ensure_ascii=False)):
        logger.warning("file checkpoint save skipped session=%s", session_id)
    return seq


def load_checkpoint(session_id: int) -> dict | None:
    return _load_file(session_id)


def _load_file(session_id: int) -> dict | None:
    p = _file_path(session_id)
    if not p.exists():
        return None
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return None
