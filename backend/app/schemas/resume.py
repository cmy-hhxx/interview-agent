from datetime import datetime

from pydantic import BaseModel, ConfigDict


class ResumeOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    filename: str
    is_sample: bool = False
    profile: dict | None
    has_file: bool = False
    created_at: datetime


class ParseResult(BaseModel):
    resume: ResumeOut
    profile: dict


class SampleResumeInfo(BaseModel):
    filename: str
    name: str
    intended_role: str
    skills: list[str]
    projects: list[str]
    preview_url: str


class ProfileUpdate(BaseModel):
    profile: dict
