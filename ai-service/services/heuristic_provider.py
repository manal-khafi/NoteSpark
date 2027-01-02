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


# ---------------------------------------------------------------------------
# Sections: a line such as "Attendees:", "Décisions :" or "المهام:" is a heading, never a bullet.
# Items under "Action items" are tasks; under "Decisions" they are key points; the attendees line
# stays a bullet but is never a takeaway or a task.

_SECTION_WORDS: dict[str, set[str]] = {
    "attendees": {"attendees", "attendee", "participants", "present", "présents", "présent", "invités",
                  "الحضور", "الحاضرون", "المشاركون"},
    "decisions": {"decisions", "decision", "décisions", "décision", "القرارات", "قرارات", "القرار"},
    "actions": {"action items", "action item", "actions", "action", "next steps", "next step", "todo", "to do",
                "to-do", "tasks", "task", "à faire", "actions à faire", "tâches", "tâche", "prochaines étapes",
                "المهام", "مهام", "مهمة", "الإجراءات", "الخطوات التالية", "المطلوب"},
    "summary": {"summary", "key takeaway", "key takeaways", "takeaway", "takeaways", "conclusion", "conclusions",
                "en résumé", "résumé", "à retenir", "الخلاصة", "ملخص", "الملخص", "الاستنتاج"},
    # Something to ask or look up: a bullet, never a task.
    "questions": {"questions", "question", "الأسئلة", "أسئلة", "سؤال"},
    "discussion": {"discussion", "notes", "agenda", "ordre du jour", "points", "النقاش", "المناقشة",
                   "جدول الأعمال", "ملاحظات"},
}
_LABEL_RE = re.compile(r"^(?P<label>[^:：\d/]{1,40}?)\s*[:：]\s*(?P<content>.*)$")
_SENTENCE_SPLIT_RE = re.compile(r"(?<=[.!?؟])\s+")
_LIST_SPLIT_RE = re.compile(r"\s*[;,،؛]\s*")


def _section_of(label: str) -> str | None:
    key = normalize_key(label).strip(" -–—*•")
    for section, words in _SECTION_WORDS.items():
        if key in words:
            return section
    return None


# Who and when, for a task. Only explicit YYYY-MM-DD dates become dueDate (never inferred); a
# relative deadline ("by Friday", "avant jeudi", "قبل الخميس") is kept as text in the description.
_EN_PRONOUNS = {"we", "i", "you", "they", "he", "she", "it", "everyone", "team", "all", "the", "this", "that"}
_FR_PRONOUNS = {"nous", "je", "tu", "il", "elle", "on", "vous", "ils", "elles", "l'équipe", "équipe", "tout", "tous"}
_EN_OWNER_RE = re.compile(
    r"^(?P<owner>[A-Z][\w'\-]+(?:\s[A-Z][\w'\-]+)?)\s+(?:will|must|should|needs to|need to|has to|have to|"
    r"is going to|is to|to)\s+(?P<rest>.+)$"
)
_FR_MODAL_RE = re.compile(r"^(?P<owner>[A-ZÀ-Ý][\w'\-]+)\s+(?:doit|devra|devrait|va|doivent)\s+(?P<rest>.+)$")
_FR_FUTURE_RE = re.compile(r"^(?P<owner>[A-ZÀ-Ý][\w'\-]+)\s+(?P<verb>\w{3,}(?:era|ira))\s+(?P<rest>.+)$")
_AR_OWNER_RE = re.compile(r"^(?:يجب\s+)?على\s+(?P<owner>\S+)\s+(?:أن\s+)?(?P<rest>.+)$")
_AR_LEADING_OWNER_RE = re.compile(r"^(?P<owner>[\u0621-\u064A]{2,})\s+(?P<rest>[سيتن][\u0621-\u064A]{2,}\s.+)$")
_NAME_LABEL_RE = re.compile(r"^@?(?P<owner>[A-ZÀ-Ý][\w'\-]+(?:\s[A-ZÀ-Ý][\w'\-]+)?)\s*[:：]\s*(?P<rest>.+)$")
_WEEKDAYS_EN = r"monday|tuesday|wednesday|thursday|friday|saturday|sunday"
_DUE_RE = {
    "en": re.compile(
        rf"\b(?:(?:by|before|until|due|on|no later than)\s+)?(?:(?:next|this)\s+)?(?:{_WEEKDAYS_EN}|tomorrow|tonight|today|"
        r"end of (?:the )?(?:day|week|month)|next week|\d{4}-\d{2}-\d{2})\b",
        re.IGNORECASE,
    ),
    "fr": re.compile(
        r"(?:\b(?:avant|d'ici|pour|jusqu'à|au plus tard|le)\s+)?(?:le\s+)?(?:\b(?:lundi|mardi|mercredi|jeudi|vendredi|"
        r"samedi|dimanche)(?:\s+prochain)?\b|\bdemain\b|la fin de la semaine|\b\d{4}-\d{2}-\d{2}\b)",
        re.IGNORECASE,
    ),
    "ar": re.compile(
        r"(?:(?:قبل|بحلول|حتى|في|يوم)\s+)?(?:يوم\s+)?(?:الأحد|الاثنين|الإثنين|الثلاثاء|الأربعاء|الخميس|الجمعة|السبت|غدًا|غدا|"
        r"نهاية الأسبوع|\d{4}-\d{2}-\d{2})"
    ),
}
_DESCRIPTION_LABELS = {"en": ("Owner", "Due"), "fr": ("Responsable", "Échéance"), "ar": ("المسؤول", "الموعد")}


def _task_parts(text: str, language: Language, in_actions: bool) -> tuple[str, str | None]:
    """(title, owner) for an action. The English and French modal forms become an instruction
    ("Sara will write the README" -> "Write the README", owner Sara)."""
    match = _NAME_LABEL_RE.match(text) if in_actions else None
    if match and normalize_key(match["owner"]) not in _EN_PRONOUNS | _FR_PRONOUNS and _section_of(match["owner"]) is None:
        return match["rest"], match["owner"]
    if language == "fr":
        match = _FR_MODAL_RE.match(text)
        if match and normalize_key(match["owner"]) not in _FR_PRONOUNS:
            return match["rest"], match["owner"]
        match = _FR_FUTURE_RE.match(text)
        if match and normalize_key(match["owner"]) not in _FR_PRONOUNS:
            return f"{match['verb'][:-1]} {match['rest']}", match["owner"]
    if language == "ar":
        match = _AR_OWNER_RE.match(text) or (_AR_LEADING_OWNER_RE.match(text) if in_actions else None)
        if match:
            return text, match["owner"]  # Arabic keeps the sentence: the verb agrees with the owner.
    match = _EN_OWNER_RE.match(text)
    if match and normalize_key(match["owner"]) not in _EN_PRONOUNS:
        return match["rest"], match["owner"]
    return text, None


def _describe(owner: str | None, due: str | None, language: Language) -> str | None:
    owner_label, due_label = _DESCRIPTION_LABELS[language]
    sep = "، " if language == "ar" else " · "
    colon = " : " if language == "fr" else ": "
    parts = ([f"{owner_label}{colon}{owner}"] if owner else []) + ([f"{due_label}{colon}{due}"] if due else [])
    return sep.join(parts) or None


def _items(raw_content: str) -> list[tuple[str, str, bool]]:
    """(text, section, explicit_task_marker) per item. Headings are consumed, not returned."""
    items: list[tuple[str, str, bool]] = []
    section = "body"
    for raw_line in re.split(r"\r?\n", raw_content):
        line = raw_line.strip()
        if not line:
            continue
        has_checkbox = bool(re.match(r"^\s*(?:[-*•]\s*)?\[\s*\]\s+", line))
        line = re.sub(r"\s+", " ", _PREFIX_RE.sub("", line)).strip()
        if not line:
            continue
        line_section, keep_label = section, True
        label = _LABEL_RE.match(line)
        if label and len(label["label"].split()) <= 4:
            known = _section_of(label["label"])
            content = label["content"].strip()
            if not content:
                # A heading line: switches the section, never becomes a bullet.
                section = known or "body"
                continue
            if known:
                line_section, keep_label = known, known == "attendees"
                if not keep_label:
                    line = content
        if line_section == "attendees":
            items.append((line.rstrip(".;؛"), "attendees", False))
            continue
        sentences = [part for part in _SENTENCE_SPLIT_RE.split(line) if part.strip()]
        for sentence in sentences:
            parts = [sentence]
            if line_section == "actions":
                pieces = [p for p in _LIST_SPLIT_RE.split(sentence) if p.strip()]
                if len(pieces) > 1 and all(len(p.split()) >= 2 for p in pieces):
                    parts = pieces
            for part in parts:
                text = part.strip().rstrip(".;؛")
                if text:
                    marker = has_checkbox or bool(_TASK_PREFIX_RE.match(text))
                    items.append((text, line_section, marker))
    return items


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
        items = _items(raw_content)

        bullets: list[str] = []
        seen_bullets: set[str] = set()
        priority: list[str] = []  # summaries and decisions: always key points
        scored: list[tuple[int, int, str]] = []  # other content, ranked
        tasks: list[dict[str, str | None]] = []
        seen_tasks: set[str] = set()

        total = len(items)
        for idx, (text, section, explicit_marker) in enumerate(items):
            bullet_text = text[:MAX_ITEM_CHARS]
            b_key = normalize_key(bullet_text)
            if b_key and b_key not in seen_bullets and len(bullets) < MAX_BULLETS:
                seen_bullets.add(b_key)
                bullets.append(bullet_text)

            if section in ("summary", "decisions"):
                priority.append(bullet_text)
            elif section not in ("attendees", "actions") and (len(text.split()) > 3 or _TAKEAWAY_CUES_RE.search(text)):
                # A short line such as the note's own title ("Project kickoff") is not a key point.
                score = 0
                if _TAKEAWAY_CUES_RE.search(text):
                    score += 4
                if idx == total - 1 and total > 1:
                    score += 2
                if idx == 0 and total > 2:
                    score += 1
                if 20 <= len(text) <= 220:
                    score += 1
                if note_type == "team_meeting" and re.search(r"\b(decided|agreed|decision|décidé|اتفقنا)\b", text, re.IGNORECASE):
                    score += 2
                scored.append((score, idx, bullet_text))

            # Decisions, questions and attendees are never tasks ("We will use PostgreSQL" is a decision).
            is_task = section == "actions" or (
                section not in ("decisions", "attendees", "summary", "questions") and _is_actionable(text, explicit_marker, lang)
            )
            if is_task and len(tasks) < MAX_TASKS:
                base, owner = _task_parts(_clean_task_title(text), lang, section == "actions")
                task_title = _clean_task_title(base)
                if task_title and task_title[0].islower():
                    task_title = task_title[0].upper() + task_title[1:]
                t_key = normalize_key(task_title)
                if task_title and t_key not in seen_tasks:
                    seen_tasks.add(t_key)
                    due = _DUE_RE[lang].search(text) or _DUE_RE["en"].search(text)
                    tasks.append(
                        {
                            "title": task_title,
                            "description": _describe(owner, due.group(0).strip() if due else None, lang),
                            "dueDate": extract_explicit_date(text),
                        }
                    )

        # Key points: summaries and decisions first, then the best-scored other content; fewer
        # than the bullets when there are more than two, and at most 5.
        cap = min(5, MAX_TAKEAWAYS, len(bullets) if len(bullets) <= 2 else max(1, (len(bullets) + 1) // 2))
        ranked = [text for _, _, text in sorted(scored, key=lambda item: (-item[0], item[1]))]
        candidates = priority + ranked or bullets
        chosen: list[str] = []
        seen_takeaways: set[str] = set()
        for text in candidates:
            t_key = normalize_key(text)
            if t_key and t_key not in seen_takeaways and len(chosen) < cap:
                seen_takeaways.add(t_key)
                chosen.append(text)
        # Keep the note's order for the chosen points.
        order = {normalize_key(b): i for i, b in enumerate(bullets)}
        takeaways = sorted(chosen, key=lambda t: order.get(normalize_key(t), len(order)))

        return {
            "bullets": bullets,
            "takeaways": takeaways,
            "tasks": tasks,
            "language": lang,
        }
