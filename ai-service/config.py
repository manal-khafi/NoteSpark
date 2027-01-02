from dataclasses import dataclass
import ipaddress
import os
from urllib.parse import urlsplit


# NoteSpark domain limits (kept in sync with backend/src/types/noteTypes.ts & taskTypes.ts)
MAX_RAW_CONTENT_CHARS = 100_000
MAX_TITLE_CHARS = 200
MAX_BULLETS = 200
MAX_TAKEAWAYS = 50
MAX_ITEM_CHARS = 1_000
MAX_TASKS = 20
MAX_TASK_TITLE_CHARS = 200
MAX_TASK_DESC_CHARS = 5_000
MAX_TAG_CHARS = 30
MAX_SUGGESTED_TAGS = 5

# External model settings (see DEPLOYMENT.md). There is no default provider,
# URL or model: an empty configuration means the local rules (heuristic), nothing leaves the server.
LLM_PROVIDERS = ("heuristic", "openai_compatible")
REASONING_EFFORTS = ("low", "medium", "high")
DEFAULT_LLM_TIMEOUT_SECONDS = 8.0  # total deadline for one model call (the backend waits 12 s)
MAX_LLM_TIMEOUT_SECONDS = 10.0  # stays below the backend's 12 s default wait for the AI service
DEFAULT_LLM_MAX_TOKENS = 2048
MIN_LLM_MAX_TOKENS = 256
MAX_LLM_MAX_TOKENS = 16_384

# Hosts that are never a hosted provider: a production service must not send notes to them.
_LOCAL_HOST_NAMES = {"localhost", "host.docker.internal", "ollama", "ai-service", "backend"}
_OLLAMA_PORT = 11434


def normalize_base_url(value: str) -> str:
    """The base URL ends right before /chat/completions: accept it with or without that suffix
    or a trailing slash, so the request path is never doubled."""
    url = value.strip().rstrip("/")
    if url.lower().endswith("/chat/completions"):
        url = url[: -len("/chat/completions")].rstrip("/")
    return url


def _is_local_host(host: str) -> bool:
    host = host.lower().strip("[]")
    if host in _LOCAL_HOST_NAMES or host.endswith(".local") or host.endswith(".internal"):
        return True
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        return False
    return ip.is_loopback or ip.is_private or ip.is_link_local or ip.is_unspecified


@dataclass(frozen=True)
class AiConfig:
    """Runtime configuration for the Flask AI service."""

    port: int = 5000
    service_token: str = ""
    llm_provider: str = "heuristic"
    llm_base_url: str = ""
    llm_api_key: str = ""
    llm_model: str = ""
    llm_timeout_seconds: float = DEFAULT_LLM_TIMEOUT_SECONDS
    llm_max_tokens: int = DEFAULT_LLM_MAX_TOKENS
    llm_reasoning_effort: str = ""
    # "production" (from AI_SERVICE_ENV, or NODE_ENV) requires AI_SERVICE_TOKEN.
    environment: str = "development"

    @property
    def is_production(self) -> bool:
        return self.environment == "production"

    @property
    def llm_requested(self) -> bool:
        return self.llm_provider == "openai_compatible"

    @property
    def llm_missing(self) -> list[str]:
        """Settings the external model needs that are empty (names only)."""
        if not self.llm_requested:
            return []
        needed = {"LLM_API_KEY": self.llm_api_key, "LLM_BASE_URL": self.llm_base_url, "LLM_MODEL": self.llm_model}
        return [name for name, value in needed.items() if not value]

    @property
    def llm_enabled(self) -> bool:
        """The external model is used only when every setting it needs is present."""
        return self.llm_requested and not self.llm_missing

    @property
    def llm_host(self) -> str:
        return urlsplit(self.llm_base_url).hostname or ""

    def config_problems(self) -> list[str]:
        """Settings that are wrong in any environment. Messages name variables, never values."""
        problems: list[str] = []
        if self.llm_provider not in LLM_PROVIDERS:
            problems.append(f"LLM_PROVIDER must be empty or one of: {', '.join(LLM_PROVIDERS)}.")
        if self.llm_reasoning_effort and self.llm_reasoning_effort not in REASONING_EFFORTS:
            problems.append(f"LLM_REASONING_EFFORT must be empty or one of: {', '.join(REASONING_EFFORTS)}.")
        return problems

    def production_problems(self) -> list[str]:
        """Settings a production service refuses to start with (names only, never values)."""
        problems = self.config_problems()
        if not self.service_token:
            problems.append("AI_SERVICE_TOKEN is required when AI_SERVICE_ENV or NODE_ENV is production.")
        if self.llm_requested:
            problems += [f"{name} is required when LLM_PROVIDER=openai_compatible." for name in self.llm_missing]
            if self.llm_base_url:
                parts = urlsplit(self.llm_base_url)
                if parts.scheme != "https":
                    problems.append("LLM_BASE_URL must start with https:// in production.")
                if not parts.hostname or _is_local_host(parts.hostname) or parts.port == _OLLAMA_PORT:
                    problems.append("LLM_BASE_URL must be a hosted provider, not a local or private address (such as Ollama).")
        return problems

    @classmethod
    def from_env(cls, overrides: dict | None = None) -> "AiConfig":
        raw = overrides or {}

        def get_str(key: str, default: str) -> str:
            # Unset or empty (as docker compose passes an unset ${VAR:-}) means the default.
            value = raw.get(key, os.environ.get(key))
            text = str(value).strip() if value is not None else ""
            return text or default

        try:
            port = int(get_str("PORT", "5000"))
        except (TypeError, ValueError):
            port = 5000
        try:
            timeout = float(get_str("LLM_TIMEOUT_SECONDS", str(DEFAULT_LLM_TIMEOUT_SECONDS)))
            timeout = min(MAX_LLM_TIMEOUT_SECONDS, max(1.0, timeout))
        except (TypeError, ValueError):
            timeout = DEFAULT_LLM_TIMEOUT_SECONDS
        try:
            max_tokens = int(get_str("LLM_MAX_TOKENS", str(DEFAULT_LLM_MAX_TOKENS)))
            max_tokens = min(MAX_LLM_MAX_TOKENS, max(MIN_LLM_MAX_TOKENS, max_tokens))
        except (TypeError, ValueError):
            max_tokens = DEFAULT_LLM_MAX_TOKENS

        return cls(
            port=port,
            service_token=get_str("AI_SERVICE_TOKEN", ""),
            llm_provider=get_str("LLM_PROVIDER", "heuristic").lower(),
            llm_base_url=normalize_base_url(get_str("LLM_BASE_URL", "")),
            llm_api_key=get_str("LLM_API_KEY", ""),
            llm_model=get_str("LLM_MODEL", ""),
            llm_timeout_seconds=timeout,
            llm_max_tokens=max_tokens,
            llm_reasoning_effort=get_str("LLM_REASONING_EFFORT", "").lower(),
            environment=(get_str("AI_SERVICE_ENV", "") or get_str("NODE_ENV", "development")).lower(),
        )
