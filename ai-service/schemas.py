from datetime import date
import re
from typing import Literal
from pydantic import BaseModel, ConfigDict, Field, field_validator

from config import (
    MAX_BULLETS,
    MAX_ITEM_CHARS,
    MAX_RAW_CONTENT_CHARS,
    MAX_TAKEAWAYS,
    MAX_TASKS,
    MAX_TASK_DESC_CHARS,
    MAX_TASK_TITLE_CHARS,
    MAX_TITLE_CHARS,
)

NoteType = Literal["lecture", "team_meeting", "study_session", "general"]
Language = Literal["en", "fr", "ar"]
ProviderName = Literal["openai_compatible", "heuristic"]

_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def is_valid_calendar_date(value: str) -> bool:
    if not _DATE_RE.match(value):
        return False
    year = int(value[:4])
    if year < 2000 or year > 2100:
        return False
    try:
        date.fromisoformat(value)
        return True
    except ValueError:
        return False


def _no_nul(value: str) -> str:
    if "\x00" in value:
        raise ValueError("NUL characters are not allowed.")
    return value


class SuggestTagsRequest(BaseModel):
    """A note's text, for tag suggestions; StructureNoteRequest adds to it."""

    model_config = ConfigDict(extra="forbid")

    rawContent: str = Field(min_length=1, max_length=MAX_RAW_CONTENT_CHARS)
    title: str | None = Field(default=None, max_length=MAX_TITLE_CHARS)
    # The person agreed to the external-provider notice. Without it no external model is called.
    allowExternal: bool = False

    @field_validator("rawContent")
    @classmethod
    def validate_raw_content(cls, value: str) -> str:
        _no_nul(value)
        trimmed = value.strip()
        if not trimmed:
            raise ValueError("rawContent must not be empty.")
        if len(trimmed) > MAX_RAW_CONTENT_CHARS:
            raise ValueError(f"rawContent exceeds {MAX_RAW_CONTENT_CHARS} characters.")
        return trimmed

    @field_validator("title")
    @classmethod
    def validate_title(cls, value: str | None) -> str | None:
        if value is None:
            return None
        _no_nul(value)
        cleaned = re.sub(r"\s+", " ", value).strip()
        return cleaned[:MAX_TITLE_CHARS] if cleaned else None


class StructureNoteRequest(SuggestTagsRequest):
    noteType: NoteType = "general"
    language: Language | None = None


class ExtractedTask(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(min_length=1, max_length=MAX_TASK_TITLE_CHARS)
    description: str | None = Field(default=None, max_length=MAX_TASK_DESC_CHARS)
    dueDate: str | None = None

    @field_validator("title")
    @classmethod
    def validate_title(cls, value: str) -> str:
        _no_nul(value)
        cleaned = re.sub(r"\s+", " ", value).strip()
        if not cleaned:
            raise ValueError("Task title must not be empty.")
        return cleaned[:MAX_TASK_TITLE_CHARS]

    @field_validator("description")
    @classmethod
    def validate_description(cls, value: str | None) -> str | None:
        if value is None:
            return None
        _no_nul(value)
        cleaned = value.strip()
        return cleaned[:MAX_TASK_DESC_CHARS] if cleaned else None

    @field_validator("dueDate")
    @classmethod
    def validate_due_date(cls, value: str | None) -> str | None:
        if value is None or value == "":
            return None
        if not is_valid_calendar_date(value):
            raise ValueError("dueDate must be a valid YYYY-MM-DD date.")
        return value


class StructureMeta(BaseModel):
    model_config = ConfigDict(extra="forbid")

    provider: ProviderName
    model: str | None = None
    fallbackUsed: bool = False
    language: Language


class StructureNoteResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    bullets: list[str] = Field(max_length=MAX_BULLETS)
    takeaways: list[str] = Field(max_length=MAX_TAKEAWAYS)
    tasks: list[ExtractedTask] = Field(max_length=MAX_TASKS)
    meta: StructureMeta

    @field_validator("bullets", "takeaways")
    @classmethod
    def validate_items(cls, items: list[str]) -> list[str]:
        cleaned: list[str] = []
        for item in items:
            _no_nul(item)
            text = item.strip()
            if text:
                cleaned.append(text[:MAX_ITEM_CHARS])
        return cleaned
