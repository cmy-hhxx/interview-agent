"""LLM provider 管理：配置加载、key 加密、用量换算、按用户配置构造 client。

配置源：backend/data/llm_providers.json（修改后无需重启，每次请求重新读取）
仅保留 opencode-go 与 deepseek 官方两个 provider。
"""
import base64
import json
from pathlib import Path

from cryptography.fernet import Fernet, InvalidToken
from fastapi import HTTPException
from sqlalchemy import select

from app.config import settings

_DATA_DIR = Path(__file__).resolve().parents[3] / "data"
_PROVIDERS_PATH = _DATA_DIR / "llm_providers.json"
_FALLBACK_PROVIDER_ID = "opencode-go"

_PROVIDER_ENV_KEYS: dict[str, str] = {
    "opencode-go": "OPENCODE_GO_API_KEY",
    "deepseek": "DEEPSEEK_API_KEY",
}


def load_providers() -> dict:
    """每次从磁盘读取，便于热更新 llm_providers.json。"""
    with open(_PROVIDERS_PATH, encoding="utf-8") as f:
        return json.load(f)


def default_provider_id() -> str:
    pid = (settings.default_llm_provider or "").strip() or _FALLBACK_PROVIDER_ID
    if find_provider(pid) is not None:
        return pid
    return _FALLBACK_PROVIDER_ID


def default_model_id(provider_id: str) -> str:
    """Provider 的默认模型：DEFAULT_LLM_MODEL > 环境模型 > catalog 推荐模型。"""
    p = find_provider(provider_id)
    if not p:
        return ""
    candidates: list[str] = []
    if provider_id == default_provider_id():
        candidates.append((settings.default_llm_model or "").strip())
    candidates.append(_provider_runtime_defaults(provider_id)["model"])
    for candidate in candidates:
        if candidate and find_model(provider_id, candidate):
            return candidate
    for m in p.get("models") or []:
        if m.get("recommended"):
            return str(m["id"])
    return str(p["models"][0]["id"]) if p.get("models") else ""


def normalize_model_id(provider_id: str, model_id: str) -> str:
    """校验 model id；无效则返回该 provider 的默认模型。"""
    mid = str(model_id or "").strip()
    if find_model(provider_id, mid):
        return mid
    return default_model_id(provider_id) or mid


def list_providers() -> list[dict]:
    """预置 provider 列表（不含 key）。"""
    return [
        {
            "id": p["id"],
            "name": p["name"],
            "base_url": p["base_url"],
            "doc_url": p.get("doc_url", ""),
            "key_hint": p.get("key_hint", ""),
            "key_prefix": p.get("key_prefix", ""),
            "note": p.get("note", ""),
            "models": p["models"],
        }
        for p in load_providers()["providers"]
    ]


def find_provider(provider_id: str) -> dict | None:
    return next(
        (p for p in load_providers()["providers"] if p["id"] == provider_id), None
    )


def find_model(provider_id: str, model_id: str) -> dict | None:
    p = find_provider(provider_id)
    if not p:
        return None
    return next((m for m in p["models"] if m["id"] == model_id), None)


def _provider_runtime_defaults(provider_id: str) -> dict:
    """Provider 的环境默认值：服务端 Key / Base URL / 默认模型。"""
    if provider_id == "opencode-go":
        return {
            "api_key": (settings.opencode_go_api_key or "").strip(),
            "base_url": (settings.opencode_go_base_url or "").strip(),
            "model": (settings.opencode_go_model or "").strip(),
        }
    if provider_id == "deepseek":
        return {
            "api_key": (settings.deepseek_api_key or "").strip(),
            "base_url": (settings.deepseek_base_url or "").strip(),
            "model": (settings.deepseek_model or "").strip(),
        }
    return {"api_key": "", "base_url": "", "model": ""}


def _fernet() -> Fernet:
    # 用 jwt_secret 派生密钥（够用；生产可换独立 SECRET）
    import hashlib

    key = hashlib.sha256(settings.jwt_secret.encode()).digest()
    return Fernet(base64.urlsafe_b64encode(key))


def encrypt_key(plain: str) -> str:
    if not plain:
        return ""
    return _fernet().encrypt(plain.encode()).decode()


def decrypt_key(encrypted: str) -> str:
    if not encrypted:
        return ""
    try:
        return _fernet().decrypt(encrypted.encode()).decode()
    except (InvalidToken, ValueError, UnicodeError) as exc:
        raise HTTPException(status_code=409, detail="已保存的 API Key 无法解密，请在模型设置中重新填写") from exc


def resolve_llm_config(
    user_provider: str,
    user_model: str,
    user_key_encrypted: str,
    use_default: bool,
) -> dict:
    """解析用户的 LLM 配置 → (base_url, api_key, model, provider, input_price, output_price)。

    - 用户填了自己的 Key：直接用用户 Key。
    - 用户未填 Key（use_default）：回落到对应 provider 的服务端环境 Key。
    - 选中的 provider 既无用户 Key 也无环境 Key：返回明确的 409 错误。
    """
    requested = (user_provider or "").strip()
    requested_provider = find_provider(requested) if requested else None
    provider = requested_provider or find_provider(default_provider_id())
    if provider is None:
        raise HTTPException(status_code=500, detail="模型服务商目录为空，请检查 data/llm_providers.json")

    env_defaults = _provider_runtime_defaults(provider["id"])
    # 旧库里的 custom/已下线 provider Key 不能挪给新的默认 provider 使用。
    has_own_key = bool(user_key_encrypted) and requested_provider is not None
    api_key = decrypt_key(user_key_encrypted) if has_own_key else env_defaults["api_key"]
    if not api_key:
        env_name = _PROVIDER_ENV_KEYS.get(provider["id"], "API_KEY")
        raise HTTPException(
            status_code=409,
            detail=(
                f"未配置「{provider['name']}」的 API Key："
                f"请在「模型设置」填写自己的 Key，或在服务端设置 {env_name}"
            ),
        )

    preferred_model = (user_model or "").strip()
    model_id = normalize_model_id(provider["id"], preferred_model) if preferred_model else default_model_id(provider["id"])
    model = find_model(provider["id"], model_id)
    if model is None:
        model = find_model(provider["id"], default_model_id(provider["id"]))
    if model is None:
        models = provider.get("models") or []
        model = next((m for m in models if m.get("recommended")), models[0] if models else None)
    if model is None:
        raise HTTPException(status_code=500, detail=f"{provider['name']} 未配置可用模型")

    base_url = env_defaults["base_url"] or provider["base_url"]
    return {
        "provider": provider["id"],
        "model": str(model["id"]),
        "base_url": base_url.rstrip("/"),
        "api_key": api_key,
        "input_price_per_m": float(model.get("input_price_per_m") or 0.0),
        "output_price_per_m": float(model.get("output_price_per_m") or 0.0),
        "use_default": bool(use_default or not has_own_key),
    }


def resolve_user_llm_config(db, user) -> dict:
    """读取 UserLlmSetting 并解析；无配置时走默认 provider。"""
    from app.models import UserLlmSetting

    setting = db.scalars(
        select(UserLlmSetting).where(UserLlmSetting.user_id == user.id)
    ).first()
    if setting is None:
        return resolve_llm_config("", "", "", use_default=True)
    return resolve_llm_config(
        setting.provider, setting.model, setting.api_key_encrypted, bool(setting.is_default)
    )


def estimate_cost(input_tokens: int, output_tokens: int, input_price_per_m: float, output_price_per_m: float) -> float:
    """token → 金额（元）。"""
    return round(
        input_tokens / 1_000_000 * input_price_per_m
        + output_tokens / 1_000_000 * output_price_per_m,
        6,
    )
