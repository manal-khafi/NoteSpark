from __future__ import annotations

import hmac
import logging

from flask import Flask, jsonify, request
from pydantic import ValidationError

from config import AiConfig
from schemas import StructureNoteRequest, SuggestTagsRequest
from services.llm_provider import build_llm_provider
from services.structurer import structure_note_request
from services.tag_suggester import suggest_tags

# Privacy: never log note content, titles, bullets, takeaways, or task text.
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
# httpx logs every request at INFO ("HTTP Request: POST <url> <status>"): keep only its warnings, so
# the only per-request line is our own fallback category.
logging.getLogger("httpx").setLevel(logging.WARNING)
logger = logging.getLogger("ai-service")


def _authorized(config: AiConfig) -> bool:
    if not config.service_token:
        return True
    header = request.headers.get("Authorization", "")
    if not header.startswith("Bearer "):
        return False
    token = header[7:].strip()
    # Constant time; bytes, so a non-ASCII header can't raise.
    return bool(token) and hmac.compare_digest(token.encode("utf-8"), config.service_token.encode("utf-8"))


def _log_mode(cfg: AiConfig) -> None:
    """One line at startup: which mode is active. Model and host are not secrets; the key is never logged."""
    for problem in cfg.config_problems():
        logger.warning("Configuration: %s", problem)
    if cfg.llm_enabled:
        effort = f", reasoning effort {cfg.llm_reasoning_effort}" if cfg.llm_reasoning_effort else ""
        logger.info(
            "AI mode: external model %s at %s (deadline %gs, max %d tokens%s); local rules as fallback.",
            cfg.llm_model, cfg.llm_host, cfg.llm_timeout_seconds, cfg.llm_max_tokens, effort,
        )
    elif cfg.llm_requested:
        logger.warning("AI mode: local rules only; external model not configured, missing: %s.", ", ".join(cfg.llm_missing))
    else:
        logger.info("AI mode: local rules only (no external model configured).")


def create_app(test_config: dict | None = None) -> Flask:
    app = Flask(__name__)
    # Slightly above MAX_RAW_CONTENT_CHARS JSON overhead.
    app.config["MAX_CONTENT_LENGTH"] = 512 * 1024
    ai_config = AiConfig.from_env(test_config)
    if ai_config.is_production:
        # Never run open or half-configured in production (names only, never values).
        problems = ai_config.production_problems()
        if problems:
            raise RuntimeError("Invalid production configuration: " + " ".join(problems))
    app.config["AI_CONFIG"] = ai_config
    _log_mode(ai_config)

    @app.get("/health")
    def health():
        cfg: AiConfig = app.config["AI_CONFIG"]
        return jsonify(
            {
                "status": "ok",
                "service": "ai-service",
                "provider": "openai_compatible" if cfg.llm_enabled else "heuristic",
                # True when notes may be sent to an external model (the backend's privacy notice).
                "external": build_llm_provider(cfg) is not None,
            }
        ), 200

    @app.get("/api/v1/auth-check")
    def auth_check():
        # Lets the backend check its AI_SERVICE_TOKEN without sending a note (/health is open).
        cfg: AiConfig = app.config["AI_CONFIG"]
        if not _authorized(cfg):
            return jsonify({"message": "Unauthorized."}), 401
        return jsonify({"status": "ok"}), 200

    @app.post("/api/v1/notes/structure")
    def structure():
        cfg: AiConfig = app.config["AI_CONFIG"]
        if not _authorized(cfg):
            return jsonify({"message": "Unauthorized."}), 401

        payload = request.get_json(silent=True)
        if not isinstance(payload, dict):
            return jsonify({"message": "Invalid JSON request body."}), 400

        try:
            req_model = StructureNoteRequest.model_validate(payload)
        except ValidationError as exc:
            first_msg = exc.errors()[0].get("msg", "Invalid request.") if exc.errors() else "Invalid request."
            return jsonify({"message": first_msg}), 400

        result = structure_note_request(req_model, cfg)
        return jsonify(result.model_dump()), 200

    @app.post("/api/v1/notes/tags")
    def tags():
        # Names for new tags, from the external model only: the local rules for tags are in the
        # backend, so a note whose AI level is "NoteSpark only" never comes here.
        cfg: AiConfig = app.config["AI_CONFIG"]
        if not _authorized(cfg):
            return jsonify({"message": "Unauthorized."}), 401
        payload = request.get_json(silent=True)
        if not isinstance(payload, dict):
            return jsonify({"message": "Invalid JSON request body."}), 400
        try:
            req_model = SuggestTagsRequest.model_validate(payload)
        except ValidationError:
            return jsonify({"message": "Invalid request."}), 400
        return jsonify(suggest_tags(req_model, cfg)), 200

    @app.errorhandler(413)
    def payload_too_large(_err):
        return jsonify({"message": "Note content is too large."}), 413

    @app.errorhandler(Exception)
    def unhandled_error(err):
        logger.error("Unhandled AI service error: %s", type(err).__name__)
        return jsonify({"message": "AI service error."}), 500

    return app


if __name__ == "__main__":
    cfg = AiConfig.from_env()
    create_app().run(host="0.0.0.0", port=cfg.port)
