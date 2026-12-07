from functools import lru_cache

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Centralized application configuration loaded from environment variables."""

    APP_NAME: str = "X-Factor"
    APP_VERSION: str = "1.0.0"
    APP_ENV: str = "development"
    DEBUG: bool = False
    LOG_LEVEL: str = "INFO"
    DATABASE_URL: str | None = "sqlite:///./data/xfactor.db"
    OPENAI_API_KEY: SecretStr | None = None
    OPENAI_MODEL: str = Field(default="gpt-5-mini", min_length=1)
    AGENT_MAX_ITERATIONS: int = Field(default=8, ge=1, le=50)
    AGENT_MAX_TOOL_CALLS: int = Field(default=12, ge=1, le=200)
    AGENT_TIMEOUT_SECONDS: float = Field(default=45, gt=0, le=600)

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )


@lru_cache
def get_settings() -> Settings:
    """Return a cached Settings instance."""
    return Settings()
