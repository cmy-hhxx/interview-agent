"""只读读取工作区简历版本（优先 versions.db，其次旧 versions/ 目录）。"""
from __future__ import annotations

import json
import os
import sqlite3
from datetime import datetime
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, status

from app.api.deps import get_current_user
from app.config import settings
from app.models import User

router = APIRouter(prefix="/api/resume-versions", tags=["resume-versions"])


def versions_dir() -> Path:
    configured = (settings.resume_versions_dir or os.environ.get("RESUME_VERSIONS_DIR") or "").strip()
    if configured:
        return Path(configured)
    for parent in Path(__file__).resolve().parents[:7]:
        cand = parent / "resume" / "versions"
        if cand.is_dir():
            return cand
    return Path(__file__).resolve().parents[5] / "resume" / "versions"


def db_path() -> Path | None:
    configured = (settings.resume_db or os.environ.get("RESUME_DB") or "").strip()
    if configured:
        path = Path(configured)
        return path if path.is_file() else None
    for parent in Path(__file__).resolve().parents[:7]:
        cand = parent / "resume" / "versions.db"
        if cand.is_file():
            return cand
    return None


def _connect_db() -> sqlite3.Connection | None:
    path = db_path()
    if path is None:
        return None
    try:
        conn = sqlite3.connect(f"file:{path}?mode=ro", uri=True, timeout=2)
        conn.row_factory = sqlite3.Row
        return conn
    except sqlite3.Error:
        return None


def _format_mmdd_hhmm(value: object) -> str:
    text = str(value or "").strip()
    if not text:
        return ""
    try:
        dt = datetime.fromisoformat(text.replace("Z", "+00:00"))
        return dt.strftime("%m-%d %H:%M")
    except ValueError:
        return f"{text[5:10]} {text[11:16]}".strip()


def _display_name(meta: dict) -> str:
    if meta.get("name_is_auto"):
        stamp = _format_mmdd_hhmm(meta.get("created_at"))
        return f"未命名版本 · {stamp}" if stamp else "未命名版本"
    return str(meta.get("name") or meta.get("id") or "未命名版本")


def _safe_json(path: Path) -> dict | None:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else None
    except (OSError, json.JSONDecodeError):
        return None


def list_resume_versions() -> list[dict]:
    conn = _connect_db()
    if conn is not None:
        try:
            rows = conn.execute(
                "SELECT id, name, created_at, parent_id FROM versions"
                " ORDER BY created_at DESC, seq DESC"
            ).fetchall()
        except sqlite3.Error:
            rows = None
        finally:
            conn.close()
        if rows is not None:
            return [
                {
                    "id": str(row["id"]),
                    "name": str(row["name"] or "未命名版本"),
                    "created_at": str(row["created_at"] or ""),
                    "parent": row["parent_id"],
                }
                for row in rows
            ]
    root = versions_dir()
    if not root.is_dir():
        return []
    items: list[dict] = []
    for entry in root.iterdir():
        if not entry.is_dir() or entry.name.startswith("."):
            continue
        meta_path = entry / "meta.json"
        cn_path = entry / "resume-cn.json"
        if not (meta_path.is_file() and cn_path.is_file()):
            continue
        meta = _safe_json(meta_path)
        if meta is None:
            continue
        vid = str(meta.get("id") or entry.name)
        items.append(
            {
                "id": vid,
                "name": _display_name(meta),
                "created_at": str(meta.get("created_at") or ""),
                "parent": meta.get("parent"),
            }
        )
    items.sort(key=lambda item: (item["created_at"], item["id"]), reverse=True)
    return items


def load_version_payload(version_id: str) -> tuple[dict, dict]:
    vid = (version_id or "").strip()
    if not vid or "/" in vid or "\\" in vid or vid.startswith("."):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="简历版本不存在")
    conn = _connect_db()
    if conn is not None:
        try:
            row = conn.execute(
                "SELECT id, name, created_at, parent_id, build_id, content_cn"
                " FROM versions WHERE id = ?",
                (vid,),
            ).fetchone()
        except sqlite3.Error:
            row = None
        finally:
            conn.close()
        if row is not None:
            try:
                cn = json.loads(row["content_cn"])
            except (TypeError, json.JSONDecodeError):
                cn = None
            if not isinstance(cn, dict):
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND, detail="简历版本不完整"
                )
            meta = {
                "id": row["id"],
                "name": row["name"],
                "created_at": row["created_at"],
                "parent_id": row["parent_id"],
                "build_id": row["build_id"],
            }
            return meta, cn
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="简历版本不存在")
    root = versions_dir().resolve()
    target = (root / vid).resolve()
    if target.parent != root or not target.is_dir():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="简历版本不存在")
    meta = _safe_json(target / "meta.json")
    cn = _safe_json(target / "resume-cn.json")
    if meta is None or cn is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="简历版本不完整")
    return meta, cn


def _append_experience(lines: list[str], title: str, block: object) -> None:
    if not isinstance(block, dict):
        return
    head_parts = [str(block.get("company") or ""), str(block.get("role") or ""), str(block.get("date") or "")]
    head = " · ".join(p for p in head_parts if p)
    lines.append(f"## {title}：{head}" if head else f"## {title}")
    for bullet in block.get("bullets") or []:
        if isinstance(bullet, (list, tuple)) and len(bullet) >= 2:
            lines.append(f"- {bullet[0]}：{bullet[1]}")
        elif isinstance(bullet, str) and bullet.strip():
            lines.append(f"- {bullet.strip()}")
    lines.append("")


def flatten_resume(cn: dict) -> str:
    """将 resume-cn.json 展平为供面试引擎阅读的 Markdown 文本。"""
    lines: list[str] = []
    name = str(cn.get("name") or "").strip()
    if name:
        lines.append(f"# {name}")
    contact = [str(cn.get(k) or "").strip() for k in ("phone", "email", "github") if cn.get(k)]
    if contact:
        lines.append("联系方式：" + " | ".join(contact))
    for key, label in (("target", "求职意向"), ("summary", "个人总结"), ("academic_summary", "学术成果"), ("offers", "Offer")):
        val = str(cn.get(key) or "").strip()
        if val:
            lines.append(f"{label}：{val}")
    lines.append("")

    _append_experience(lines, "工作经历", cn.get("work"))
    _append_experience(lines, "实习经历", cn.get("internship"))

    papers = cn.get("papers") or []
    if isinstance(papers, list) and papers:
        lines.append("## 学术论文")
        for p in papers:
            if isinstance(p, dict):
                parts = [str(p.get("title") or ""), str(p.get("venue") or ""), str(p.get("detail") or ""), str(p.get("date") or "")]
                text = " ".join(x for x in parts if x).strip()
                if text:
                    lines.append(f"- {text}")
        lines.append("")

    skills = cn.get("skills") or []
    if isinstance(skills, list) and skills:
        lines.append("## 专业技能")
        for item in skills:
            if isinstance(item, (list, tuple)) and len(item) >= 2:
                lines.append(f"- {item[0]}：{item[1]}")
            elif isinstance(item, str) and item.strip():
                lines.append(f"- {item.strip()}")
        lines.append("")

    edu = cn.get("education") or []
    if isinstance(edu, list) and edu:
        lines.append("## 教育背景")
        for item in edu:
            if isinstance(item, (list, tuple)):
                lines.append("- " + " · ".join(str(x) for x in item if str(x).strip()))
            elif isinstance(item, str) and item.strip():
                lines.append(f"- {item.strip()}")
        lines.append("")

    return "\n".join(lines).strip()


def extract_profile(cn: dict) -> dict:
    """从 resume-cn.json 提取轻量画像（供引擎项目配额与关键词匹配使用）。"""
    skills: list[str] = []
    for item in cn.get("skills") or []:
        if isinstance(item, (list, tuple)) and len(item) >= 2:
            raw = str(item[1])
            for sep in ("、", "，", ",", "；", ";"):
                raw = raw.replace(sep, "|")
            for tok in raw.split("|"):
                cleaned = tok.strip("。 ")
                if cleaned:
                    skills.append(cleaned)
        elif isinstance(item, str) and item.strip():
            skills.append(item.strip())

    projects: list[dict] = []
    for key in ("work", "internship"):
        block = cn.get(key)
        if not isinstance(block, dict):
            continue
        for bullet in block.get("bullets") or []:
            if isinstance(bullet, (list, tuple)) and len(bullet) >= 2:
                projects.append(
                    {
                        "name": str(bullet[0]).strip(),
                        "description": str(bullet[1]).strip(),
                        "tech_stack": skills[:8],
                    }
                )
    return {
        "name": str(cn.get("name") or "").strip(),
        "target": str(cn.get("target") or "").strip(),
        "skills": skills[:30],
        "projects": projects[:8],
    }


@router.get("")
def get_resume_versions(current_user: User = Depends(get_current_user)) -> dict:  # noqa: ARG001
    return {"versions": list_resume_versions()}
