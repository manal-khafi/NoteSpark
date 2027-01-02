"""The built-in rules (heuristic) on realistic, fictional meeting notes in English, French and
Arabic: section headings are not bullets, decisions are key points, actions are tasks with an
owner and a deadline. Only an explicit YYYY-MM-DD date becomes dueDate; a relative deadline
("by Friday") stays text in the description, never an invented date."""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app import create_app

EN = (
    "Project kickoff\n"
    "Attendees: Sara, Youssef, Lina\n"
    "Discussion:\n"
    "- The MVP covers notes and tasks.\n"
    "- Hosting stays on Railway.\n"
    "Decisions:\n"
    "- We will use PostgreSQL.\n"
    "- Releases happen every two weeks.\n"
    "Action items:\n"
    "- Sara will write the README by Friday\n"
    "- Youssef must prepare the schema before next Tuesday\n"
    "- Lina to book the demo room on 2027-03-02"
)
FR = (
    "Réunion de lancement\n"
    "Participants : Nadia, Omar\n"
    "Décisions :\n"
    "- La démo aura lieu en ligne.\n"
    "Actions à faire : Nadia doit préparer les diapositives avant jeudi, Omar enregistrera la vidéo d'ici vendredi"
)
AR = (
    "اجتماع الفريق\n"
    "الحضور: سارة، يوسف\n"
    "القرارات:\n"
    "- سنستخدم قاعدة بيانات PostgreSQL.\n"
    "المهام:\n"
    "- سارة ستكتب التقرير قبل الخميس\n"
    "- يوسف يجهز العرض يوم 2027-01-15"
)


def structure(raw: str) -> dict:
    client = create_app({"TESTING": True}).test_client()
    res = client.post("/api/v1/notes/structure", json={"rawContent": raw, "noteType": "team_meeting"})
    assert res.status_code == 200
    body = res.get_json()
    assert body["meta"] == {"provider": "heuristic", "model": None, "fallbackUsed": False, "language": body["meta"]["language"]}
    return body


def by_title(body: dict) -> dict:
    return {t["title"]: t for t in body["tasks"]}


def test_english_kickoff_sections_decisions_and_actions():
    body = structure(EN)
    assert body["meta"]["language"] == "en"
    for heading in ("Attendees:", "Discussion:", "Decisions:", "Action items:", "Discussion", "Decisions", "Action items"):
        assert heading not in body["bullets"]
    assert "Attendees: Sara, Youssef, Lina" in body["bullets"]
    # Decisions are key points; the attendees line and the note's title are not.
    assert "We will use PostgreSQL" in body["takeaways"]
    assert "Releases happen every two weeks" in body["takeaways"]
    assert "Project kickoff" not in body["takeaways"]
    assert not any(t.startswith("Attendees") for t in body["takeaways"])
    assert len(body["takeaways"]) < len(body["bullets"])
    # Exactly the three actions: a decision ("We will use ...") is not a task.
    tasks = by_title(body)
    assert set(tasks) == {"Write the README by Friday", "Prepare the schema before next Tuesday", "Book the demo room on 2027-03-02"}
    assert tasks["Write the README by Friday"] == {"title": "Write the README by Friday", "description": "Owner: Sara · Due: by Friday", "dueDate": None}
    assert tasks["Prepare the schema before next Tuesday"]["description"] == "Owner: Youssef · Due: before next Tuesday"
    assert tasks["Prepare the schema before next Tuesday"]["dueDate"] is None
    assert tasks["Book the demo room on 2027-03-02"]["description"] == "Owner: Lina · Due: on 2027-03-02"
    assert tasks["Book the demo room on 2027-03-02"]["dueDate"] == "2027-03-02"


def test_french_inline_actions_are_split_with_owner_and_deadline():
    body = structure(FR)
    assert body["meta"]["language"] == "fr"
    assert not any(b.startswith("Actions à faire") or b.startswith("Décisions") for b in body["bullets"])
    assert "Nadia doit préparer les diapositives avant jeudi" in body["bullets"]
    assert "Omar enregistrera la vidéo d'ici vendredi" in body["bullets"]
    assert body["takeaways"] == ["La démo aura lieu en ligne"]
    tasks = by_title(body)
    assert tasks == {
        "Préparer les diapositives avant jeudi": {
            "title": "Préparer les diapositives avant jeudi",
            "description": "Responsable : Nadia · Échéance : avant jeudi",
            "dueDate": None,
        },
        "Enregistrer la vidéo d'ici vendredi": {
            "title": "Enregistrer la vidéo d'ici vendredi",
            "description": "Responsable : Omar · Échéance : d'ici vendredi",
            "dueDate": None,
        },
    }


def test_arabic_tasks_section_with_names_and_dates():
    body = structure(AR)
    assert body["meta"]["language"] == "ar"
    assert "المهام:" not in body["bullets"] and "المهام" not in body["bullets"]
    assert "القرارات:" not in body["bullets"]
    assert body["takeaways"] == ["سنستخدم قاعدة بيانات PostgreSQL"]
    tasks = by_title(body)
    assert set(tasks) == {"سارة ستكتب التقرير قبل الخميس", "يوسف يجهز العرض يوم 2027-01-15"}
    assert tasks["سارة ستكتب التقرير قبل الخميس"]["description"] == "المسؤول: سارة، الموعد: قبل الخميس"
    assert tasks["سارة ستكتب التقرير قبل الخميس"]["dueDate"] is None
    assert tasks["يوسف يجهز العرض يوم 2027-01-15"]["description"].startswith("المسؤول: يوسف")
    assert tasks["يوسف يجهز العرض يوم 2027-01-15"]["dueDate"] == "2027-01-15"


def test_a_plain_note_without_sections_still_works():
    body = structure("We reviewed the budget.\nThe team agreed to cut hosting costs.\nTODO: Send the new budget to finance.")
    assert len(body["bullets"]) == 3
    assert [t["title"] for t in body["tasks"]] == ["Send the new budget to finance"]
    assert body["tasks"][0]["description"] is None
    assert any("agreed" in t for t in body["takeaways"])


def test_auth_check_needs_the_token_and_reveals_nothing():
    client = create_app({"TESTING": True, "AI_SERVICE_TOKEN": "internal-test-secret"}).test_client()
    assert client.get("/api/v1/auth-check").status_code == 401
    assert client.get("/api/v1/auth-check", headers={"Authorization": "Bearer wrong"}).status_code == 401
    ok = client.get("/api/v1/auth-check", headers={"Authorization": "Bearer internal-test-secret"})
    assert ok.status_code == 200
    assert ok.get_json() == {"status": "ok"}
    # Without a token configured (development), the check passes like every route.
    assert create_app({"TESTING": True, "AI_SERVICE_TOKEN": ""}).test_client().get("/api/v1/auth-check").status_code == 200


def test_text_on_the_heading_line_is_kept_in_every_language():
    for note, content in (
        ("Decisions: we launch Monday", "we launch Monday"),
        ("Décisions : on lance lundi", "on lance lundi"),
        ("القرارات: نطلق يوم الاثنين", "نطلق يوم الاثنين"),
    ):
        body = structure(note)
        assert body["bullets"] == [content]
        assert body["takeaways"] == [content]
        assert body["tasks"] == []


def test_questions_are_bullets_never_tasks():
    for note, question in (
        ("Questions:\nShould we create a proof?", "Should we create a proof?"),
        ("Questions : Il faut réviser la preuve ?", "Il faut réviser la preuve ?"),
        ("الأسئلة:\nهل يجب إعداد البرهان؟", "هل يجب إعداد البرهان؟"),
    ):
        body = structure(note)
        assert body["bullets"] == [question]
        assert body["tasks"] == []
