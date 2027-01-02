from __future__ import annotations

import logging
import re

from config import MAX_SUGGESTED_TAGS, MAX_TAG_CHARS, AiConfig
from schemas import SuggestTagsRequest
from services.heuristic_provider import detect_language, normalize_key
from services.llm_provider import LLMError, build_llm_provider

# Operational logger: never log note text, titles or tags.
logger = logging.getLogger("ai-service")


def clean_tags(items: object) -> list[str]:
    """The model's answer is untrusted: only short, different, one-line names, at most
    MAX_SUGGESTED_TAGS. The backend checks their characters and its own limits again."""
    result: list[str] = []
    seen: set[str] = set()
    for entry in items[:50] if isinstance(items, list) else []:
        if not isinstance(entry, str) or not entry.isprintable():
            continue
        name = re.sub(r"\s+", " ", entry).strip().lstrip("#").strip()
        key = normalize_key(name)
        if not name or len(name) > MAX_TAG_CHARS or key in seen:
            continue
        seen.add(key)
        result.append(name)
        if len(result) >= MAX_SUGGESTED_TAGS:
            break
    return result


def suggest_tags(req: SuggestTagsRequest, config: AiConfig) -> dict:
    """provider "none": no external model was used, so the backend's own rules answer."""
    provider = build_llm_provider(config) if req.allowExternal else None
    if provider is None:
        return {"tags": [], "provider": "none", "fallbackUsed": False}
    try:
        tags = clean_tags(provider.suggest_tags(req.rawContent, req.title, detect_language(req.rawContent), config))
        if not tags:
            raise LLMError("empty")
        return {"tags": tags, "provider": "openai_compatible", "fallbackUsed": False}
    except LLMError as exc:
        suffix = f", retry after {exc.retry_after}s" if exc.retry_after is not None else ""
        logger.warning("LLM tags fallback: %s%s", exc.category, suffix)
    except Exception as exc:
        logger.warning("LLM tags fallback: error (%s)", type(exc).__name__)
    return {"tags": [], "provider": "none", "fallbackUsed": True}
