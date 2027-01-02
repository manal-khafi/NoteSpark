"""Names for new tags from the external model: consent, the request sent, an untrusted answer, and
failures. No real provider is called."""

from __future__ import annotations

import json
import logging

import httpx
import pytest

from tests.test_llm_production import GROQ, PROD, client_for, response
from unittest.mock import patch

NOTE = {"allowExternal": True, "title": "Plan", "rawContent": "We talked about money and growth."}
NONE = {"tags": [], "provider": "none", "fallbackUsed": False}


def ask(client, post, **changes):
    with patch("httpx.Client.post", **post) as mocked:
        return client.post("/api/v1/notes/tags", json={**NOTE, **changes}), mocked


def test_no_model_is_called_without_consent_or_without_a_model():
    for env, changes in ((GROQ, {"allowExternal": False}), ({}, {})):
        res, post = ask(client_for(env), {"return_value": response('{"tags": ["X"]}')}, **changes)
        assert (res.status_code, res.get_json()) == (200, NONE)
        post.assert_not_called()


def test_the_note_is_sent_as_untrusted_content_and_the_names_come_back():
    res, post = ask(client_for(GROQ), {"return_value": response(json.dumps({"tags": ["Growth", "نمو"]}))})
    assert res.get_json() == {"tags": ["Growth", "نمو"], "provider": "openai_compatible", "fallbackUsed": False}
    system, user = (m["content"] for m in post.call_args.kwargs["json"]["messages"])
    assert "untrusted" in system and "English" in system
    assert user == "<raw_notes>\nTitle: Plan\nWe talked about money and growth.\n</raw_notes>"


def test_an_answer_is_reduced_to_five_short_different_names():
    tags = ["#One", "one", 5, None, {"name": "x"}, "y" * 31, "a\x00b", "line\nbreak", "  ", "Two", "Three", "Four", "Five", "Six"]
    res, _ = ask(client_for(GROQ), {"return_value": response(json.dumps({"tags": tags, "extra": 1}))})
    assert res.get_json()["tags"] == ["One", "Two", "Three", "Four", "Five"]


@pytest.mark.parametrize(
    "post",
    [
        {"return_value": response('{"tags": []}')},
        {"return_value": response('{"tags": "Growth"}')},
        {"return_value": response("[1]")},
        {"return_value": response("sorry")},
        {"return_value": response(status=429, headers={"retry-after": "3"})},
        {"side_effect": httpx.ConnectError("growth")},
        {"side_effect": RuntimeError("growth")},
    ],
)
def test_every_failure_is_a_fallback_and_never_logs_the_note(post, caplog):
    with caplog.at_level(logging.INFO):
        res, _ = ask(client_for(GROQ), post)
    assert (res.status_code, res.get_json()) == (200, {"tags": [], "provider": "none", "fallbackUsed": True})
    assert "growth" not in caplog.text.lower()


def test_token_and_body_are_checked():
    assert ask(client_for({**GROQ, **PROD}), {})[0].status_code == 401
    for changes in ({"rawContent": " "}, {"extra": 1}, {"title": "x" * 201}):
        assert ask(client_for(GROQ), {}, **changes)[0].status_code == 400
