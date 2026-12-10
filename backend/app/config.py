from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    app_name: str = "face-agent"
    app_env: str = "development"  # development | production
    debug: bool = True
    jwt_secret: str = "dev-secret-change-me"
    jwt_algorithm: str = "HS256"
    jwt_expire_days: int = 7
    database_url: str = "sqlite:///./data/face_agent.db"

    # 模型服务商：opencode-go（默认）与 deepseek 官方
    opencode_go_api_key: str = ""
    opencode_go_base_url: str = "https://opencode.ai/inference/go/openai/v1"
    opencode_go_model: str = "deepseek-v4.1-flash"
    deepseek_api_key: str = ""
    deepseek_base_url: str = "https://api.deepseek.com"
    deepseek_model: str = "deepseek-v4-flash"
    default_llm_provider: str = "opencode-go"
    default_llm_model: str = ""  # 空=使用所选 provider 的 OPENCODE_GO_MODEL / DEEPSEEK_MODEL

    whisper_model: str = "small"  # tiny | base | small（越大越准越慢；上传兜底用）
    # 空=开发开、生产关；true/false 强制覆盖（云端先下掉语音）
    voice_enabled: str = ""
    # 逗号分隔；生产经 Nginx 同源时可留空
    cors_origins: str = "http://localhost:3000,http://127.0.0.1:3000"
    public_origin: str = ""  # 可选：单个对外域名，自动并入 CORS

    # 主链路默认使用MG/KG，异常回退旧检索；false可立即回滚。
    graph_retrieval_enabled: bool = True
    graph_rerank_enabled: bool = True
    graph_rerank_shortlist: int = 30
    graph_snapshot_path: str = "graph/mgkg-45033-active-v1.zip"
    graph_include_drafts: bool = False
    graph_max_projects: int = 3
    graph_max_scene_seeds: int = 2
    graph_max_concept_seeds: int = 6
    graph_seed_catalog_chars: int = 512000
    graph_kg_candidate_limit: int = 300
    graph_mg_candidate_limit: int = 200
    graph_final_limit: int = 100
    graph_kg_final_quota: int = 60
    graph_mg_final_quota: int = 40
    graph_max_depth: int = 2

    # TG：拷打节点按知识点/场景挂载；只有真实触发顺序写入有向边。
    tg_graph_path: str = "data/tg_graph.json"
    tg_retrieval_enabled: bool = True
    tg_max_depth: int = 2
    tg_max_nodes: int = 12

    # 错标审核队列（可选 RocketMQ）
    rocketmq_namesrv: str = ""
    rocketmq_tag_mismatch_topic: str = ""
    rocketmq_producer_group: str = "face-agent-tag-mismatch"

    # Redis（会话 checkpoint；未配置则回落文件）
    redis_url: str = ""

    # auto：生产使用隔离容器，开发仅运行本地受信任代码。
    code_runner_backend: str = "auto"  # auto | docker | local | disabled
    code_runner_image: str = "deepask-code-runner:local"

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    @field_validator("app_env")
    @classmethod
    def _norm_env(cls, v: str) -> str:
        return (v or "development").strip().lower()

    @property
    def cors_origin_list(self) -> list[str]:
        origins = [o.strip() for o in self.cors_origins.split(",") if o.strip()]
        pub = self.public_origin.strip()
        if pub and pub not in origins:
            origins.append(pub)
        return origins

    @property
    def is_production(self) -> bool:
        return self.app_env == "production"

    @property
    def voice_on(self) -> bool:
        raw = (self.voice_enabled or "").strip().lower()
        if raw in {"1", "true", "yes", "on"}:
            return True
        if raw in {"0", "false", "no", "off"}:
            return False
        return not self.is_production


settings = Settings()
