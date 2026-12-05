from __future__ import annotations

import hmac
import logging

from flask import Flask, jsonify, request
from pydantic import ValidationError

from config import AiConfig
from schemas import StructureNoteRequest
from services.llm_provider import build_llm_provider
from services.structurer import structure_note_request

# Privacy: never log note content, titles, bullets, takeaways, or task text.
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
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


def create_app(test_config: dict | None = None) -> Flask:
    app = Flask(__name__)
    # Slightly above MAX_RAW_CONTENT_CHARS JSON overhead.
    app.config["MAX_CONTENT_LENGTH"] = 512 * 1024
    ai_config = AiConfig.from_env(test_config)
    if ai_config.is_production and not ai_config.service_token:
        # Never run open in production: the backend must authenticate.
        raise RuntimeError("AI_SERVICE_TOKEN is required when AI_SERVICE_ENV or NODE_ENV is production.")
    app.config["AI_CONFIG"] = ai_config

    @app.get("/health")
    def health():
        cfg: AiConfig = app.config["AI_CONFIG"]
        return jsonify(
            {
                "status": "ok",
                "service": "ai-service",
                "provider": cfg.llm_provider if cfg.llm_api_key else "heuristic",
                # True when notes may be sent to an external model (the backend's privacy notice).
                "external": build_llm_provider(cfg) is not None,
            }
        ), 200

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
