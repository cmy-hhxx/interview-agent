"""LLM 设置与用量 API：用户配自己的 key/模型，查询在应用上花的钱。"""
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.db import get_db
from app.models import LLMUsage, User, UserLlmSetting
from app.services.llm.manager import (
    default_model_id,
    default_provider_id,
    encrypt_key,
    find_model,
    find_provider,
    list_providers,
    load_providers,
    normalize_model_id,
)
from app.services.llm_usage_stats import summarize_user_usage

router = APIRouter(prefix="/api/settings", tags=["settings"])


class LlmSettingIn(BaseModel):
    provider: str = "opencode-go"
    model: str = "deepseek-v4.1-flash"
    api_key: str = ""  # 空 = 使用该 provider 的服务端环境 Key


class LlmSettingOut(BaseModel):
    provider: str
    model: str
    use_default: bool  # True = 未配自己的 key，走服务端环境 Key
    catalog_version: int = 0
    catalog_updated: str = ""
    providers: list


def _catalog_meta() -> dict:
    raw = load_providers()
    return {
        "catalog_version": int(raw.get("version") or 0),
        "catalog_updated": str(raw.get("updated") or ""),
    }


def _setting_out(*, provider: str, model: str, use_default: bool) -> LlmSettingOut:
    meta = _catalog_meta()
    return LlmSettingOut(
        provider=provider,
        model=model,
        use_default=use_default,
        providers=list_providers(),
        **meta,
    )


def _setting(db: Session, user_id: int) -> UserLlmSetting | None:
    return db.scalars(
        select(UserLlmSetting).where(UserLlmSetting.user_id == user_id)
    ).first()


def _default_setting() -> LlmSettingOut:
    provider = default_provider_id()
    return _setting_out(
        provider=provider,
        model=default_model_id(provider),
        use_default=True,
    )


@router.get("/llm")
def get_llm_setting(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> LlmSettingOut:
    s = _setting(db, current_user.id)
    if s is None:
        return _default_setting()
    provider = find_provider(s.provider) or find_provider(default_provider_id())
    if provider is None:
        return _default_setting()
    model = normalize_model_id(provider["id"], s.model)
    changed = False
    if s.provider != provider["id"]:
        # 已下线的 provider 不兼容它们的 Key；保留 provider/model 迁移，清掉旧 Key。
        s.provider = provider["id"]
        s.api_key_encrypted = ""
        s.is_default = 1
        changed = True
    if s.model != model:
        s.model = model
        changed = True
    if changed:
        db.commit()
    return _setting_out(
        provider=provider["id"],
        model=model,
        use_default=bool(s.is_default or not s.api_key_encrypted),
    )


@router.put("/llm")
def put_llm_setting(
    payload: LlmSettingIn,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> LlmSettingOut:
    provider = find_provider(payload.provider)
    if provider is None:
        raise HTTPException(status_code=400, detail="不支持的模型服务商")
    model = payload.model if find_model(provider["id"], payload.model) else normalize_model_id(
        provider["id"], payload.model
    )
    if find_model(provider["id"], model) is None:
        raise HTTPException(status_code=400, detail="不支持的模型")
    api_key = (payload.api_key or "").strip()

    s = _setting(db, current_user.id)
    if s is None:
        s = UserLlmSetting(user_id=current_user.id)
        db.add(s)
    s.provider = provider["id"]
    s.model = model[:64]
    if api_key:
        s.api_key_encrypted = encrypt_key(api_key)
        s.is_default = 0
    else:
        # 清空 key → 回落到该 provider 的服务端环境 Key
        s.api_key_encrypted = ""
        s.is_default = 1
    s.updated_at = datetime.now(timezone.utc)
    db.commit()
    return _setting_out(
        provider=s.provider,
        model=s.model,
        use_default=bool(s.is_default or not s.api_key_encrypted),
    )


@router.get("/usage")
def get_usage(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    return summarize_user_usage(db, current_user.id)


@router.get("/usage/session/{session_id}")
def get_session_usage(
    session_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    rows = db.scalars(
        select(LLMUsage).where(
            LLMUsage.user_id == current_user.id,
            LLMUsage.session_id == session_id,
        )
    ).all()
    return {
        "session_id": session_id,
        "calls": len(rows),
        "input_tokens": sum(r.input_tokens for r in rows),
        "output_tokens": sum(r.output_tokens for r in rows),
        "cost_yuan": round(sum(r.cost_yuan for r in rows), 4),
    }
