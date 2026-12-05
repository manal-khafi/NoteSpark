from __future__ import annotations

import re
import unicodedata

from config import (
    MAX_BULLETS,
    MAX_ITEM_CHARS,
    MAX_TAKEAWAYS,
    MAX_TASKS,
    MAX_TASK_TITLE_CHARS,
)
from schemas import Language, NoteType, is_valid_calendar_date

_ARABIC_CHAR_RE = re.compile(r"[\u0600-\u06FF]")
_FRENCH_CHAR_RE = re.compile(r"[éèêëàâùûôîïçœÉÈÊËÀÂÙÛÔÎÏÇŒ]")
_FRENCH_WORD_RE = re.compile(
    r"\b(le|la|les|des|une|pour|avec|dans|est|sont|nous|vous|donc|faire|tâche|réunion|résumé|doit|devons|préparer)\b",
    re.IGNORECASE,
)

_PREFIX_RE = re.compile(r"^\s*(?:[-*•–—]+|\d+[.)]|\[[ xX]?\])\s*")
_CLAUSE_SPLIT_RE = re.compile(r"(?:\r?\n)+|(?<=[.!?؟؛])\s+")
_EXPLICIT_DATE_RE = re.compile(r"\b(\d{4}-\d{2}-\d{2})\b")

_TASK_PREFIX_RE = re.compile(
    r"^\s*(?:\[\s*\]\s*|(?:todo|action(?:\s+item)?|task|next\s+step|à\s+faire|tâche|مهمة|المطلوب)\s*[:\-–]\s*)",
    re.IGNORECASE,
)

_EN_TASK_RE = re.compile(
    r"\b(todo|action item|next step|must|need to|needs to|have to|should|will|prepare|review|send|update|create|fix|schedule|share|follow up|submit|complete|check|write|finalize|deploy|test)\b",
    re.IGNORECASE,
)
_FR_TASK_RE = re.compile(
    r"(?:^|\s)(à faire|il faut|je dois|tu dois|nous devons|vous devez|doit|devons|préparer|envoyer|réviser|vérifier|mettre à jour|créer|corriger|planifier|partager|finaliser|compléter|rédiger|tester)\b",
    re.IGNORECASE,
)
_AR_TASK_RE = re.compile(
    r"(يجب|ينبغي|علينا|سأقوم|سنقوم|يرجى|المطلوب|مهمة|مراجعة|إرسال|تحديث|إعداد|إنشاء|إصلاح|جدولة|مشاركة|متابعة|إكمال|كتابة)"
)

_TAKEAWAY_CUES_RE = re.compile(
    r"(key takeaway|takeaway|important|conclusion|summary|in summary|therefore|decided|agreed|main point|overall|"
    r"en résumé|résumé|à retenir|conclusion|important|décidé|décision|donc|l'essentiel|"
    r"الخلاصة|الأهم|النتيجة|مهم|تم الاتفاق|الاستنتاج|بشكل عام)",
    re.IGNORECASE,
)


def normalize_key(text: str) -> str:
    collapsed = re.sub(r"\s+", " ", unicodedata.normalize("NFC", text)).strip()
    return collapsed.casefold()


def detect_language(text: str, hint: Language | None = None) -> Language:
    if hint in ("en", "fr", "ar"):
        return hint
    arabic_count = len(_ARABIC_CHAR_RE.findall(text))
    if arabic_count >= 2:
        return "ar"
    french_score = len(_FRENCH_CHAR_RE.findall(text)) + len(_FRENCH_WORD_RE.findall(text))
    if french_score >= 2:
        return "fr"
    return "en"


def extract_explicit_date(text: str) -> str | None:
    for match in _EXPLICIT_DATE_RE.findall(text):
        if is_valid_calendar_date(match):
            return match
    return None


def _split_clauses(raw_content: str) -> list[tuple[str, bool]]:
    """Split raw notes into (cleaned_text, had_checkbox_or_task_prefix) tuples."""
    clauses: list[tuple[str, bool]] = []
    for chunk in _CLAUSE_SPLIT_RE.split(raw_content):
        raw_line = chunk.strip()
        if not raw_line:
            continue
        has_checkbox = bool(re.match(r"^\s*(?:[-*•]\s*)?\[\s*\]\s+", raw_line))
        no_bullet = _PREFIX_RE.sub("", raw_line).strip()
        # Handle inline semicolon-separated list items only when a line is short/list-like.
        text = re.sub(r"\s+", " ", no_bullet).strip().rstrip(".;؛")
        if text:
            clauses.append((text, has_checkbox or bool(_TASK_PREFIX_RE.match(no_bullet))))
    return clauses


def _is_actionable(text: str, explicit_marker: bool, language: Language) -> bool:
    if explicit_marker or _TASK_PREFIX_RE.match(text):
        return True
    if language == "ar":
        return bool(_AR_TASK_RE.search(text))
    if language == "fr":
        return bool(_FR_TASK_RE.search(text) or _EN_TASK_RE.search(text))
    return bool(_EN_TASK_RE.search(text))


def _clean_task_title(text: str) -> str:
    cleaned = _TASK_PREFIX_RE.sub("", text).strip()
    cleaned = re.sub(r"\s+", " ", cleaned).strip(" -–—:.;؛")
    return cleaned[:MAX_TASK_TITLE_CHARS]


class HeuristicProvider:
    """Cautious deterministic structurer used offline or as fallback when LLM fails."""

    def generate(
        self,
        raw_content: str,
        title: str | None = None,
        note_type: NoteType = "general",
        language: Language | None = None,
    ) -> dict:
        lang = detect_language(raw_content, language)
        clauses = _split_clauses(raw_content)

        bullets: list[str] = []
        seen_bullets: set[str] = set()
        scored_for_takeaways: list[tuple[int, int, str]] = []
        tasks: list[dict[str, str | None]] = []
        seen_tasks: set[str] = set()

        total = len(clauses)
        for idx, (clause, explicit_marker) in enumerate(clauses):
            bullet_text = clause[:MAX_ITEM_CHARS]
            b_key = normalize_key(bullet_text)
            if b_key and b_key not in seen_bullets and len(bullets) < MAX_BULLETS:
                seen_bullets.add(b_key)
                bullets.append(bullet_text)

            # Score for key takeaways (favor explicit summary cues, conclusion/opening, moderate length).
            score = 0
            if _TAKEAWAY_CUES_RE.search(clause):
                score += 4
            if idx == total - 1 and total > 1:
                score += 2
            if idx == 0 and total > 2:
                score += 1
            if 20 <= len(clause) <= 220:
                score += 1
            if note_type == "team_meeting" and re.search(r"\b(decided|agreed|decision|décidé|اتفقنا)\b", clause, re.IGNORECASE):
                score += 2
            scored_for_takeaways.append((score, idx, bullet_text))

            if _is_actionable(clause, explicit_marker, lang) and len(tasks) < MAX_TASKS:
                task_title = _clean_task_title(clause)
                t_key = normalize_key(task_title)
                if task_title and t_key not in seen_tasks:
                    seen_tasks.add(t_key)
                    tasks.append(
                        {
                            "title": task_title,
                            "description": None,
                            "dueDate": extract_explicit_date(clause),
                        }
                    )

        # Pick up to 5 concise takeaways without repeating the entire bullet list when > 2 bullets exist.
        max_takeaways = min(5, MAX_TAKEAWAYS)
        if total <= 2:
            chosen = [(idx, text) for _, idx, text in scored_for_takeaways[:max_takeaways]]
        else:
            # Prefer high-scoring points, limited to <= ceil(total / 2) and <= 5 so takeaways stay concise.
            target_count = min(max_takeaways, max(1, (total + 1) // 2))
            ranked = sorted(scored_for_takeaways, key=lambda item: (-item[0], item[1]))
            chosen = sorted([(idx, text) for _, idx, text in ranked[:target_count]], key=lambda item: item[0])

        takeaways: list[str] = []
        seen_takeaways: set[str] = set()
        for _, text in chosen:
            t_key = normalize_key(text)
            if t_key and t_key not in seen_takeaways:
                seen_takeaways.add(t_key)
                takeaways.append(text[:MAX_ITEM_CHARS])

        return {
            "bullets": bullets,
            "takeaways": takeaways,
            "tasks": tasks,
            "language": lang,
        }
