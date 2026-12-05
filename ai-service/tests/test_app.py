from __future__ import annotations

import json
import sys
from pathlib import Path
from unittest.mock import MagicMock, patch

import httpx
import pytest

# Ensure ai-service root is importable regardless of pytest working directory.
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app import create_app


def make_client(config_overrides: dict | None = None):
    app = create_app({"TESTING": True, **(config_overrides or {})})
    return app.test_client()


def test_health_endpoint():
    client = make_client()
    res = client.get("/health")
    assert res.status_code == 200
    assert res.get_json() == {
        "status": "ok",
        "service": "ai-service",
        "provider": "heuristic",
    }


def test_english_note_bullets_takeaways_tasks_and_explicit_dates_only():
    client = make_client()
    res = client.post(
        "/api/v1/notes/structure",
        json={
            "title": "Architecture Sync",
            "noteType": "team_meeting",
            "rawContent": (
                "- Reviewed database indexing bottlenecks.\n"
                "- Reviewed database indexing bottlenecks.\n"
                "- We agreed to keep rawContent immutable.\n"
                "- TODO: Prepare migration checklist tomorrow.\n"
                "- Action: Send API schema update by 2026-12-15.\n"
                "Key takeaway: Keeping original notes intact builds user trust."
            ),
        },
    )
    assert res.status_code == 200
    body = res.get_json()
    assert body["meta"] == {
        "provider": "heuristic",
        "model": None,
        "fallbackUsed": False,
        "language": "en",
    }
    # Duplicate bullet suppressed.
    assert body["bullets"].count("Reviewed database indexing bottlenecks") == 1
    assert len(body["bullets"]) == 5
    # Takeaways are concise and fewer than bullets.
    assert 1 <= len(body["takeaways"]) < len(body["bullets"])
    assert any("original notes intact" in t for t in body["takeaways"])
    # Tasks: "tomorrow" is NOT fabricated into a date; literal YYYY-MM-DD is preserved.
    tasks = body["tasks"]
    assert len(tasks) == 2
    assert tasks[0]["title"] == "Prepare migration checklist tomorrow"
    assert tasks[0]["dueDate"] is None
    assert tasks[1]["title"] == "Send API schema update by 2026-12-15"
    assert tasks[1]["dueDate"] == "2026-12-15"


def test_french_note_multilingual():
    client = make_client()
    res = client.post(
        "/api/v1/notes/structure",
        json={
            "title": "Réunion produit",
            "noteType": "team_meeting",
            "rawContent": (
                "- Nous avons discuté de la nouvelle interface de recherche.\n"
                "- À faire: Préparer la maquette pour la démo.\n"
                "- Il faut vérifier les traductions françaises avant 2026-12-20.\n"
                "En résumé: La priorité reste la simplicité de l'éditeur."
            ),
        },
    )
    assert res.status_code == 200
    body = res.get_json()
    assert body["meta"]["language"] == "fr"
    assert len(body["bullets"]) == 4
    assert any("simplicité" in t for t in body["takeaways"])
    titles = [t["title"] for t in body["tasks"]]
    assert any("Préparer la maquette" in title for title in titles)
    assert any(t["dueDate"] == "2026-12-20" for t in body["tasks"])


def test_arabic_note_multilingual():
    client = make_client()
    res = client.post(
        "/api/v1/notes/structure",
        json={
            "title": "ملاحظات الاجتماع",
            "noteType": "study_session",
            "rawContent": (
                "- ناقشنا بنية قاعدة البيانات الجديدة.\n"
                "- يجب مراجعة واجهة برمجة التطبيقات.\n"
                "- مهمة: إعداد خطة الاختبار قبل 2026-12-18.\n"
                "الخلاصة: الحفاظ على النص الأصلي أولوية أساسية."
            ),
        },
    )
    assert res.status_code == 200
    body = res.get_json()
    assert body["meta"]["language"] == "ar"
    assert len(body["bullets"]) == 4
    assert any("الحفاظ على النص الأصلي" in t for t in body["takeaways"])
    assert len(body["tasks"]) >= 2
    assert any(t["dueDate"] == "2026-12-18" for t in body["tasks"])


def test_input_validation_errors():
    client = make_client()
    assert client.post("/api/v1/notes/structure", json={}).status_code == 400
    assert client.post("/api/v1/notes/structure", json={"rawContent": "   "}).status_code == 400
    assert client.post("/api/v1/notes/structure", json={"rawContent": "bad\x00text"}).status_code == 400
    assert client.post("/api/v1/notes/structure", json={"rawContent": "ok", "noteType": "invalid"}).status_code == 400
    assert client.post("/api/v1/notes/structure", json={"rawContent": "ok", "unknown": 1}).status_code == 400
    assert client.post("/api/v1/notes/structure", json={"rawContent": "a" * 100_001}).status_code == 400


def test_bearer_token_protection_when_configured():
    client = make_client({"AI_SERVICE_TOKEN": "internal-test-secret"})
    assert client.post("/api/v1/notes/structure", json={"rawContent": "Hello world."}).status_code == 401
    assert (
        client.post(
            "/api/v1/notes/structure",
            json={"rawContent": "Hello world."},
            headers={"Authorization": "Bearer wrong-token"},
        ).status_code
        == 401
    )
    ok = client.post(
        "/api/v1/notes/structure",
        json={"rawContent": "Hello world."},
        headers={"Authorization": "Bearer internal-test-secret"},
    )
    assert ok.status_code == 200


def test_openai_compatible_provider_success_and_strips_fabricated_due_dates():
    client = make_client(
        {
            "LLM_PROVIDER": "openai_compatible",
            "LLM_API_KEY": "test-key",
            "LLM_MODEL": "gpt-4o-mini",
            "LLM_BASE_URL": "https://example.invalid/v1",
        }
    )
    mock_payload = {
        "choices": [
            {
                "message": {
                    "content": json.dumps(
                        {
                            "bullets": ["Point A", "Point A", "Point B"],
                            "takeaways": ["Core insight"],
                            "tasks": [
                                {"title": "Review PR", "description": None, "dueDate": "2099-01-01"},
                                {"title": "Ship docs by 2026-12-22", "description": "Final pass", "dueDate": "2026-12-22"},
                            ],
                        }
                    )
                }
            }
        ]
    }
    mock_resp = MagicMock()
    mock_resp.json.return_value = mock_payload
    mock_resp.raise_for_status.return_value = None

    with patch("httpx.Client.post", return_value=mock_resp):
        res = client.post(
            "/api/v1/notes/structure",
            json={"rawContent": "Review PR tomorrow. Ship docs by 2026-12-22."},
        )

    assert res.status_code == 200
    body = res.get_json()
    assert body["meta"] == {
        "provider": "openai_compatible",
        "model": "gpt-4o-mini",
        "fallbackUsed": False,
        "language": "en",
    }
    assert body["bullets"] == ["Point A", "Point B"]
    assert body["takeaways"] == ["Core insight"]
    # Fabricated 2099-01-01 stripped because it wasn't in rawContent; explicit 2026-12-22 kept.
    assert body["tasks"][0]["dueDate"] is None
    assert body["tasks"][1]["dueDate"] == "2026-12-22"


@pytest.mark.parametrize(
    "side_effect",
    [
        httpx.TimeoutException("timed out"),
        httpx.ConnectError("unreachable"),
        ValueError("invalid json"),
    ],
)
def test_openai_compatible_failure_falls_back_to_heuristic(side_effect):
    client = make_client(
        {
            "LLM_PROVIDER": "openai_compatible",
            "LLM_API_KEY": "test-key",
            "LLM_MODEL": "gpt-4o-mini",
        }
    )
    with patch("httpx.Client.post", side_effect=side_effect):
        res = client.post(
            "/api/v1/notes/structure",
            json={"rawContent": "TODO: Update tests.\nKey takeaway: Fallback keeps service resilient."},
        )
    assert res.status_code == 200
    body = res.get_json()
    assert body["meta"]["provider"] == "heuristic"
    assert body["meta"]["fallbackUsed"] is True
    assert len(body["bullets"]) >= 1
    assert len(body["takeaways"]) >= 1
    assert any("Update tests" in t["title"] for t in body["tasks"])


def test_clamps_oversized_llm_output_to_notespark_limits():
    client = make_client(
        {
            "LLM_PROVIDER": "openai_compatible",
            "LLM_API_KEY": "test-key",
        }
    )
    oversized_bullets = [f"Bullet {i} " + ("x" * 1100) for i in range(250)]
    oversized_takeaways = [f"Takeaway {i}" for i in range(80)]
    oversized_tasks = [{"title": f"Task {i} " + ("y" * 300), "description": None, "dueDate": None} for i in range(30)]
    mock_resp = MagicMock()
    mock_resp.raise_for_status.return_value = None
    mock_resp.json.return_value = {
        "choices": [
            {
                "message": {
                    "content": json.dumps(
                        {
                            "bullets": oversized_bullets,
                            "takeaways": oversized_takeaways,
                            "tasks": oversized_tasks,
                        }
                    )
                }
            }
        ]
    }
    with patch("httpx.Client.post", return_value=mock_resp):
        res = client.post("/api/v1/notes/structure", json={"rawContent": "Some valid note content."})

    assert res.status_code == 200
    body = res.get_json()
    assert len(body["bullets"]) == 200
    assert all(len(b) <= 1000 for b in body["bullets"])
    assert len(body["takeaways"]) == 50
    assert len(body["tasks"]) == 20
    assert all(len(t["title"]) <= 200 for t in body["tasks"])
