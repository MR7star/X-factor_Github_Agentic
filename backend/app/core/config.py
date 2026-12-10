from functools import lru_cache

from pydantic import Field, SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Centralized application configuration loaded from environment variables."""

    APP_NAME: str = "X-Factor"
    APP_VERSION: str = "1.0.0"
    APP_ENV: str = "development"
    DEBUG: bool = False
    LOG_LEVEL: str = "INFO"
    DATABASE_URL: str | None = "sqlite:///./data/xfactor.db"
    AUTH_SIGNING_KEY: SecretStr | None = None
    ACCESS_TOKEN_EXPIRE_MINUTES: int = Field(default=30, ge=1, le=1440)
    EXECUTION_MODE: str = Field(default="LIVE", pattern="^(DEMO|LIVE)$")
    OPENAI_API_KEY: SecretStr | None = None
    OPENAI_MODEL: str = Field(default="gpt-5-mini", min_length=1)
    OPENAI_EMBEDDING_MODEL: str = Field(default="text-embedding-3-small", min_length=1)
    POLICY_DOCUMENT_DIRECTORY: str = "./backend/policies"
    POLICY_INDEX_DIRECTORY: str = "./data/policy-index"
    POLICY_CHUNK_SIZE: int = Field(default=900, ge=100, le=10000)
    POLICY_CHUNK_OVERLAP: int = Field(default=120, ge=0, le=9999)
    POLICY_RETRIEVAL_TOP_K: int = Field(default=5, ge=1, le=20)
    POLICY_RETRIEVAL_MIN_SCORE: float = Field(default=0.15, ge=-1, le=1)
    AGENT_MAX_ITERATIONS: int = Field(default=8, ge=1, le=50)
    AGENT_MAX_TOOL_CALLS: int = Field(default=12, ge=1, le=200)
    AGENT_TIMEOUT_SECONDS: float = Field(default=45, gt=0, le=600)
    AGENT_MAX_RETRIES: int = Field(default=2, ge=0, le=10)
    AGENT_RETRY_BASE_DELAY_SECONDS: float = Field(default=0.1, ge=0, le=30)
    AGENT_RETRY_MAX_DELAY_SECONDS: float = Field(default=2, ge=0, le=60)
    AGENT_MAX_RECOVERY_ATTEMPTS: int = Field(default=4, ge=1, le=20)
    APPROVAL_EXPIRY_MINUTES: int = Field(default=60, ge=1, le=10080)

    @model_validator(mode="after")
    def validate_policy_chunking(self):
        if self.POLICY_CHUNK_OVERLAP >= self.POLICY_CHUNK_SIZE:
            raise ValueError("POLICY_CHUNK_OVERLAP must be smaller than POLICY_CHUNK_SIZE.")
        if self.AGENT_RETRY_MAX_DELAY_SECONDS < self.AGENT_RETRY_BASE_DELAY_SECONDS:
            raise ValueError("AGENT_RETRY_MAX_DELAY_SECONDS must be at least the retry base delay.")
        return self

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
