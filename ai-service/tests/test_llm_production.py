"""Hosted model (OpenAI-compatible, Groq by default): configuration, production safeguards,
the request sent, the total deadline, and the fallback to the local rules for every failure.
No real provider is called: httpx.Client.post is replaced in every test."""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path
from unittest.mock import patch

import httpx
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app import create_app
from config import AiConfig, normalize_base_url

KEY = "gsk_test_key_never_logged"
GROQ = {
    "LLM_PROVIDER": "openai_compatible",
    "LLM_API_KEY": KEY,
    "LLM_BASE_URL": "https://api.groq.com/openai/v1",
    "LLM_MODEL": "openai/gpt-oss-20b",
}
PROD = {"AI_SERVICE_ENV": "production", "AI_SERVICE_TOKEN": "internal-token"}
NOTE = {"allowExternal": True, "rawContent": "TODO: Send the report.\nKey takeaway: Fallback keeps the service useful."}
GOOD = {"bullets": ["Send the report"], "takeaways": ["Model answer"], "tasks": [{"title": "Send the report", "description": None, "dueDate": None}]}


def client_for(overrides: dict):
    return create_app({"TESTING": True, **overrides}).test_client()


def response(content: object = None, status: int = 200, headers: dict | None = None, finish_reason: str = "stop", body: object = None) -> httpx.Response:
    request = httpx.Request("POST", "https://api.groq.com/openai/v1/chat/completions")
    if body is not None:
        return httpx.Response(status, content=body, headers=headers or {}, request=request)
    payload = {"choices": [{"message": {"content": content}, "finish_reason": finish_reason}]} if status < 400 else {"error": {"message": "provider error"}}
    return httpx.Response(status, json=payload, headers=headers or {}, request=request)


def structure(client, post):
    with patch("httpx.Client.post", **post) as mocked:
        res = client.post("/api/v1/notes/structure", json=NOTE)
    assert res.status_code == 200
    return res.get_json(), mocked


# ---------------------------------------------------------------------------
# Configuration


@pytest.mark.parametrize(
    "value",
    [
        "https://api.groq.com/openai/v1",
        "https://api.groq.com/openai/v1/",
        "https://api.groq.com/openai/v1/chat/completions",
        "https://api.groq.com/openai/v1/chat/completions/",
        "  https://api.groq.com/openai/v1/Chat/Completions ",
    ],
)
def test_base_url_is_normalized_so_the_path_is_never_doubled(value):
    assert normalize_base_url(value) == "https://api.groq.com/openai/v1"
    client = client_for({**GROQ, "LLM_BASE_URL": value})
    _, post = structure(client, {"return_value": response(json.dumps(GOOD))})
    assert post.call_args.args[0] == "https://api.groq.com/openai/v1/chat/completions"


def test_request_shape_auth_tokens_and_json_mode():
    client = client_for({**GROQ, "LLM_MAX_TOKENS": "1500"})
    body, post = structure(client, {"return_value": response(json.dumps(GOOD))})
    sent = post.call_args.kwargs
    assert sent["headers"]["Authorization"] == f"Bearer {KEY}"
    assert sent["json"]["model"] == "openai/gpt-oss-20b"
    assert sent["json"]["max_completion_tokens"] == 1500
    assert sent["json"]["response_format"] == {"type": "json_object"}
    assert "reasoning_effort" not in sent["json"]
    assert "<raw_notes>" in sent["json"]["messages"][1]["content"]
    assert body["meta"] == {"provider": "openai_compatible", "model": "openai/gpt-oss-20b", "fallbackUsed": False, "language": "en"}
    assert body["takeaways"] == ["Model answer"]


def test_reasoning_effort_is_sent_only_when_set():
    client = client_for({**GROQ, "LLM_REASONING_EFFORT": "low"})
    _, post = structure(client, {"return_value": response(json.dumps(GOOD))})
    assert post.call_args.kwargs["json"]["reasoning_effort"] == "low"


def test_numeric_settings_are_clamped():
    cfg = AiConfig.from_env({"LLM_TIMEOUT_SECONDS": "0.1", "LLM_MAX_TOKENS": "10"})
    assert cfg.llm_timeout_seconds == 1.0
    assert cfg.llm_max_tokens == 256
    cfg = AiConfig.from_env({"LLM_TIMEOUT_SECONDS": "600", "LLM_MAX_TOKENS": "999999"})
    assert cfg.llm_timeout_seconds == 10.0
    assert cfg.llm_max_tokens == 16384
    # The model deadline never exceeds 10 s, so it stays below the backend's 12 s wait.
    for value, expected in (("9.5", 9.5), ("10", 10.0), ("10.5", 10.0), ("11", 10.0), ("60", 10.0)):
        assert AiConfig.from_env({"LLM_TIMEOUT_SECONDS": value}).llm_timeout_seconds == expected, value
    cfg = AiConfig.from_env({"LLM_TIMEOUT_SECONDS": "soon", "LLM_MAX_TOKENS": "many"})
    assert (cfg.llm_timeout_seconds, cfg.llm_max_tokens) == (8.0, 2048)


@pytest.mark.parametrize("missing", ["LLM_API_KEY", "LLM_BASE_URL", "LLM_MODEL"])
def test_incomplete_config_uses_the_local_rules_and_says_what_is_missing(missing, caplog):
    with caplog.at_level("INFO"):
        client = client_for({**GROQ, missing: ""})
    assert client.get("/health").get_json()["external"] is False
    body, post = structure(client, {"return_value": response(json.dumps(GOOD))})
    post.assert_not_called()
    # Not a failure: the model was never configured, so this is not reported as a fallback.
    assert body["meta"]["provider"] == "heuristic"
    assert body["meta"]["fallbackUsed"] is False
    assert f"missing: {missing}" in caplog.text
    assert KEY not in caplog.text


def test_empty_config_is_local_rules_without_warning(caplog):
    with caplog.at_level("INFO"):
        client = client_for({"LLM_PROVIDER": "", "LLM_API_KEY": "", "LLM_BASE_URL": "", "LLM_MODEL": ""})
    assert "AI mode: local rules only (no external model configured)." in caplog.text
    body, post = structure(client, {"return_value": response(json.dumps(GOOD))})
    post.assert_not_called()
    assert body["meta"]["provider"] == "heuristic"


def test_startup_line_names_model_and_host_never_the_key(caplog):
    with caplog.at_level("INFO"):
        client_for(GROQ)
    assert "external model openai/gpt-oss-20b at api.groq.com" in caplog.text
    assert "deadline 8s" in caplog.text
    assert KEY not in caplog.text


# ---------------------------------------------------------------------------
# Production safeguards


def test_production_starts_with_groq_or_with_no_model():
    assert client_for({**PROD, **GROQ}).get("/health").get_json()["external"] is True
    assert client_for({**PROD, "LLM_PROVIDER": ""}).get("/health").get_json()["external"] is False


@pytest.mark.parametrize(
    "changes, message",
    [
        ({"LLM_API_KEY": ""}, "LLM_API_KEY is required"),
        ({"LLM_MODEL": ""}, "LLM_MODEL is required"),
        ({"LLM_BASE_URL": ""}, "LLM_BASE_URL is required"),
        ({"LLM_BASE_URL": "http://api.groq.com/openai/v1"}, "must start with https://"),
        ({"LLM_BASE_URL": "https://localhost:11434/v1"}, "not a local or private address"),
        ({"LLM_BASE_URL": "https://127.0.0.1/v1"}, "not a local or private address"),
        ({"LLM_BASE_URL": "https://10.1.2.3/v1"}, "not a local or private address"),
        ({"LLM_BASE_URL": "https://host.docker.internal/v1"}, "not a local or private address"),
        ({"LLM_BASE_URL": "https://ollama/v1"}, "not a local or private address"),
        ({"LLM_BASE_URL": "https://llm.example.com:11434/v1"}, "not a local or private address"),
        ({"LLM_PROVIDER": "groq"}, "LLM_PROVIDER must be empty or one of"),
        ({"LLM_REASONING_EFFORT": "max"}, "LLM_REASONING_EFFORT must be empty or one of"),
    ],
)
def test_production_refuses_an_incomplete_or_unsafe_model_config(changes, message):
    with pytest.raises(RuntimeError) as error:
        create_app({**PROD, **GROQ, **changes})
    assert message in str(error.value)
    assert KEY not in str(error.value)


# ---------------------------------------------------------------------------
# Every failure falls back to the local rules, says so, and logs only a category


def _assert_fallback(body):
    assert body["meta"]["provider"] == "heuristic"
    assert body["meta"]["model"] is None
    assert body["meta"]["fallbackUsed"] is True
    assert any("Send the report" in t["title"] for t in body["tasks"])
    assert "Model answer" not in body["takeaways"]


@pytest.mark.parametrize(
    "post, category",
    [
        ({"return_value": response(status=429, headers={"retry-after": "7"})}, "rate_limited, retry after 7s"),
        ({"return_value": response(status=429)}, "rate_limited"),
        ({"return_value": response(status=401)}, "auth_failed"),
        ({"return_value": response(status=404)}, "not_found"),
        ({"return_value": response(status=413)}, "too_large"),
        ({"return_value": response(status=400)}, "http_400"),
        ({"return_value": response(status=503)}, "http_5xx"),
        ({"side_effect": httpx.ConnectError("connection refused")}, "unreachable"),
        ({"side_effect": httpx.ReadTimeout("read timed out")}, "timeout"),
        ({"return_value": response(body=b"<html>gateway</html>")}, "invalid_response"),
        ({"return_value": response(body=b'{"choices": []}')}, "invalid_response"),
        ({"return_value": response("this is not json")}, "invalid_json"),
        ({"return_value": response('["a", "list"]')}, "invalid_shape"),
        ({"return_value": response(json.dumps({"bullets": "not a list", "takeaways": 3, "tasks": None}))}, "empty"),
        ({"return_value": response(None, finish_reason="length")}, "truncated"),
        ({"return_value": response('{"bullets": ["cut', finish_reason="length")}, "truncated"),
        ({"return_value": response("")}, "empty"),
    ],
)
def test_failures_fall_back_and_log_only_the_category(post, category, caplog):
    client = client_for(GROQ)
    with caplog.at_level("INFO"):
        body, _ = structure(client, post)
    _assert_fallback(body)
    assert f"LLM fallback to heuristic: {category}" in caplog.text
    for secret in (KEY, "Send the report", "Fallback keeps", "api.groq.com/openai/v1/chat"):
        assert secret not in caplog.text


def test_total_deadline_stops_waiting_for_a_slow_provider(caplog):
    def slow(*_args, **_kwargs):
        time.sleep(3)
        return response(json.dumps(GOOD))

    client = client_for({**GROQ, "LLM_TIMEOUT_SECONDS": "1"})
    started = time.monotonic()
    with caplog.at_level("INFO"):
        body, _ = structure(client, {"side_effect": slow})
    elapsed = time.monotonic() - started
    assert elapsed < 2.5, elapsed
    _assert_fallback(body)
    assert "LLM fallback to heuristic: timeout" in caplog.text


def test_reasoning_tags_and_fences_are_removed_before_parsing():
    content = "<think>Plan the JSON first.</think>\n```json\n" + json.dumps(GOOD) + "\n```"
    body, _ = structure(client_for(GROQ), {"return_value": response(content)})
    assert body["meta"]["provider"] == "openai_compatible"
    assert body["takeaways"] == ["Model answer"]


def test_a_short_preamble_before_the_json_is_tolerated():
    body, _ = structure(client_for(GROQ), {"return_value": response("Here is the JSON: " + json.dumps(GOOD))})
    assert body["meta"]["provider"] == "openai_compatible"


def test_an_unexpected_error_still_falls_back(caplog):
    with caplog.at_level("INFO"):
        body, _ = structure(client_for(GROQ), {"side_effect": RuntimeError(f"boom {KEY}")})
    _assert_fallback(body)
    assert "LLM fallback to heuristic: error (RuntimeError)" in caplog.text
    assert KEY not in caplog.text


def test_health_never_reveals_the_key_or_the_url():
    health = client_for(GROQ).get("/health").get_json()
    assert health == {"status": "ok", "service": "ai-service", "provider": "openai_compatible", "external": True}


# ---------------------------------------------------------------------------
# Real httpx stack (MockTransport instead of the network): httpx's own request log stays off


@pytest.mark.parametrize("status, category", [(200, None), (429, "rate_limited, retry after 3s"), (503, "http_5xx")])
def test_httpx_request_lines_are_not_logged(status, category, caplog):
    import logging

    def handler(request: httpx.Request) -> httpx.Response:
        if status == 200:
            return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(GOOD)}, "finish_reason": "stop"}]})
        return httpx.Response(status, headers={"retry-after": "3"}, json={"error": {"message": "x"}})

    real_client = httpx.Client
    transport = httpx.MockTransport(handler)
    client = client_for(GROQ)  # imports app, which sets the httpx logger to WARNING

    def run():
        with patch("httpx.Client", side_effect=lambda **kwargs: real_client(transport=transport, **kwargs)):
            res = client.post("/api/v1/notes/structure", json=NOTE)
        assert res.status_code == 200
        return res.get_json()

    # Control: with httpx at INFO, this same path does log the request line (so the test can fail).
    httpx_logger = logging.getLogger("httpx")
    assert httpx_logger.level == logging.WARNING
    httpx_logger.setLevel(logging.INFO)
    try:
        with caplog.at_level("INFO"):
            run()
        assert "HTTP Request: POST https://api.groq.com/openai/v1/chat/completions" in caplog.text
    finally:
        httpx_logger.setLevel(logging.WARNING)
    caplog.clear()

    with caplog.at_level("INFO"):
        body = run()
    assert body["meta"]["provider"] == ("openai_compatible" if status == 200 else "heuristic")
    for leaked in ("HTTP Request", "api.groq.com/openai/v1/chat/completions", "HTTP/1.1", KEY, "Send the report", "Fallback keeps"):
        assert leaked not in caplog.text, leaked
    if category:
        assert f"LLM fallback to heuristic: {category}" in caplog.text
    else:
        assert caplog.text == ""
