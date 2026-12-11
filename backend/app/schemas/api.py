from pydantic import BaseModel, Field, field_validator, model_validator


class CreateSessionRequest(BaseModel):
    resume_id: int | None = None
    resume_version_id: str | None = None
    interview_mode: str = Field(default="full", pattern="^(full|specialized)$")  # 全流程混合 | 专项专场
    interview_type: str = Field(default="full", pattern="^(full|ba_gu|project|hr)$")
    question_count: int = Field(default=8, ge=4, le=20)  # 总轮次上限
    # 目标岗位 / 企业：开练时写入，引擎规划与提问会消费
    target_role: str = Field(default="", max_length=128)
    target_company: str = Field(default="", max_length=128)
    # 本场可选：岗位 JD / 练习焦点 —— 仅用于题库召回加权，不锁死规划范围
    job_description: str = Field(default="", max_length=4000)
    practice_focus: str = Field(default="", max_length=500)
    # 自定义设置
    dedup_scope: str = Field(default="all", pattern="^(none|last5|last10|all)$")
    review_mode: bool = False  # 按成长档案短板复习
    prepare: bool = False  # 后台提前预约准备

    @model_validator(mode="after")
    def require_resume_source(self) -> "CreateSessionRequest":
        if self.resume_id is None and not (self.resume_version_id or "").strip():
            raise ValueError("请提供 resume_id 或 resume_version_id")
        return self


class SessionOut(BaseModel):
    session_id: int
    status: str
    stage: str = ""
    message: str = ""
    # 开练自定义设置回显，便于确认是否生效
    settings_applied: dict | None = None


class CreateProgressOut(BaseModel):
    status: str  # creating | ready | failed
    progress: int = 0
    label: str = ""
    step: str = ""
    detail: str = ""  # 规划失败时的可读原因（如 LLM Key 无效）
    settings_applied: dict | None = None


class AnswerRequest(BaseModel):
    text: str = Field(min_length=1, max_length=2000)
    submission_id: str | None = Field(default=None, min_length=1, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")
    expected_version: int | None = Field(default=None, ge=1)

    @field_validator("text")
    @classmethod
    def nonblank_text(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("回答不能为空")
        return value.strip()


class AnswerOut(BaseModel):
    message: str
    stage: str
    status: str
    finished: bool = False
    report: dict | None = None
