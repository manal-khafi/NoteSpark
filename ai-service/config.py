from dataclasses import dataclass
import os


# NoteSpark domain limits (kept in sync with backend/src/types/noteTypes.ts & taskTypes.ts)
MAX_RAW_CONTENT_CHARS = 100_000
MAX_TITLE_CHARS = 200
MAX_BULLETS = 200
MAX_TAKEAWAYS = 50
MAX_ITEM_CHARS = 1_000
MAX_TASKS = 20
MAX_TASK_TITLE_CHARS = 200
MAX_TASK_DESC_CHARS = 5_000


@dataclass(frozen=True)
class AiConfig:
    """Runtime configuration for the Flask AI service."""

    port: int = 5000
    service_token: str = ""
    llm_provider: str = "heuristic"
    llm_base_url: str = "https://api.openai.com/v1"
    llm_api_key: str = ""
    llm_model: str = "gpt-4o-mini"
    llm_timeout_seconds: float = 7.0
    # "production" (from AI_SERVICE_ENV, or NODE_ENV) requires AI_SERVICE_TOKEN.
    environment: str = "development"

    @property
    def is_production(self) -> bool:
        return self.environment == "production"

    @classmethod
    def from_env(cls, overrides: dict | None = None) -> "AiConfig":
        raw = overrides or {}

        def get_str(key: str, default: str) -> str:
            # Unset or empty (as docker compose passes an unset ${VAR:-}) means the default.
            value = raw.get(key, os.environ.get(key))
            text = str(value).strip() if value is not None else ""
            return text or default

        port_val = get_str("PORT", "5000")
        timeout_val = get_str("LLM_TIMEOUT_SECONDS", "7")
        try:
            port = int(port_val)
        except (TypeError, ValueError):
            port = 5000
        try:
            timeout = max(1.0, float(timeout_val))
        except (TypeError, ValueError):
            timeout = 7.0

        provider = get_str("LLM_PROVIDER", "heuristic").lower() or "heuristic"
        base_url = get_str("LLM_BASE_URL", "https://api.openai.com/v1").rstrip("/")
        return cls(
            port=port,
            service_token=get_str("AI_SERVICE_TOKEN", ""),
            llm_provider=provider,
            llm_base_url=base_url,
            llm_api_key=get_str("LLM_API_KEY", ""),
            llm_model=get_str("LLM_MODEL", "gpt-4o-mini"),
            llm_timeout_seconds=timeout,
            environment=(get_str("AI_SERVICE_ENV", "") or get_str("NODE_ENV", "development")).lower(),
        )
