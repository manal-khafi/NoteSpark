from __future__ import annotations

import logging
import re

from config import (
    MAX_BULLETS,
    MAX_ITEM_CHARS,
    MAX_TAKEAWAYS,
    MAX_TASKS,
    MAX_TASK_DESC_CHARS,
    MAX_TASK_TITLE_CHARS,
    AiConfig,
)
from schemas import ExtractedTask, Language, StructureMeta, StructureNoteRequest, StructureNoteResponse
from services.heuristic_provider import HeuristicProvider, detect_language, extract_explicit_date, normalize_key
from pydantic import ValidationError

from services.llm_provider import LLMError, build_llm_provider

# Operational logger: never log rawContent, titles, bullets, takeaways, or task titles.
logger = logging.getLogger("ai-service")


def _clean_text_list(items: object, max_items: int) -> list[str]:
    if not isinstance(items, list):
        return []
    result: list[str] = []
    seen: set[str] = set()
    for entry in items:
        if not isinstance(entry, str):
            continue
        cleaned = entry.replace("\x00", "").strip()[:MAX_ITEM_CHARS]
        key = normalize_key(cleaned)
        if cleaned and key not in seen:
            seen.add(key)
            result.append(cleaned)
            if len(result) >= max_items:
                break
    return result


def _clean_tasks(items: object, raw_content: str) -> list[ExtractedTask]:
    if not isinstance(items, list):
        return []
    result: list[ExtractedTask] = []
    seen: set[str] = set()
    for entry in items:
        if not isinstance(entry, dict):
            continue
        raw_title = entry.get("title")
        if not isinstance(raw_title, str):
            continue
        title = re.sub(r"\s+", " ", raw_title.replace("\x00", "")).strip()[:MAX_TASK_TITLE_CHARS]
        key = normalize_key(title)
        if not title or key in seen:
            continue

        raw_desc = entry.get("description")
        description: str | None = None
        if isinstance(raw_desc, str):
            desc_clean = raw_desc.replace("\x00", "").strip()[:MAX_TASK_DESC_CHARS]
            description = desc_clean or None

        raw_due = entry.get("dueDate")
        due_date: str | None = None
        if isinstance(raw_due, str) and raw_due in raw_content:
            due_date = extract_explicit_date(raw_due)

        seen.add(key)
        result.append(ExtractedTask(title=title, description=description, dueDate=due_date))
        if len(result) >= MAX_TASKS:
            break
    return result


def structure_note_request(req: StructureNoteRequest, config: AiConfig) -> StructureNoteResponse:
    language: Language = detect_language(req.rawContent, req.language)
    heuristic = HeuristicProvider()
    llm_provider = build_llm_provider(config) if req.allowExternal else None

    if llm_provider is not None:
        try:
            raw_output = llm_provider.generate(
                raw_content=req.rawContent,
                title=req.title,
                note_type=req.noteType,
                language=language,
                config=config,
            )
            bullets = _clean_text_list(raw_output.get("bullets"), MAX_BULLETS)
            takeaways = _clean_text_list(raw_output.get("takeaways"), MAX_TAKEAWAYS)
            tasks = _clean_tasks(raw_output.get("tasks"), req.rawContent)
            if bullets or takeaways or tasks:
                return StructureNoteResponse(
                    bullets=bullets,
                    takeaways=takeaways,
                    tasks=tasks,
                    meta=StructureMeta(
                        provider="openai_compatible",
                        model=config.llm_model or None,
                        fallbackUsed=False,
                        language=language,
                    ),
                )
            raise LLMError("empty")
        except LLMError as exc:
            # Category only (and Retry-After seconds on 429): never note text, the key or the URL.
            suffix = f", retry after {exc.retry_after}s" if exc.retry_after is not None else ""
            logger.warning("LLM fallback to heuristic: %s%s", exc.category, suffix)
            fallback_used = True
        except ValidationError:
            logger.warning("LLM fallback to heuristic: invalid_shape")
            fallback_used = True
        except Exception as exc:
            logger.warning("LLM fallback to heuristic: error (%s)", type(exc).__name__)
            fallback_used = True
    else:
        fallback_used = False

    heuristic_out = heuristic.generate(
        raw_content=req.rawContent,
        title=req.title,
        note_type=req.noteType,
        language=language,
    )
    return StructureNoteResponse(
        bullets=_clean_text_list(heuristic_out.get("bullets"), MAX_BULLETS),
        takeaways=_clean_text_list(heuristic_out.get("takeaways"), MAX_TAKEAWAYS),
        tasks=_clean_tasks(heuristic_out.get("tasks"), req.rawContent),
        meta=StructureMeta(
            provider="heuristic",
            model=None,
            fallbackUsed=fallback_used,
            language=language,
        ),
    )
