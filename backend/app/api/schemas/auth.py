from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator


class LoginRequest(BaseModel):
    email: str = Field(min_length=3, max_length=320)
    password: str = Field(min_length=1, max_length=1024)

    @field_validator("email")
    @classmethod
    def valid_email(cls, value: str) -> str:
        normalized = value.strip().lower()
        if normalized.count("@") != 1 or "." not in normalized.rsplit("@", 1)[-1]:
            raise ValueError("Enter a valid email address.")
        return normalized


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_at: datetime


class SignupRequest(LoginRequest):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=255)
    password: str = Field(min_length=12, max_length=1024)

    @field_validator("name")
    @classmethod
    def valid_name(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized or any(ord(char) < 32 for char in normalized):
            raise ValueError("Enter a valid name.")
        return normalized

    @field_validator("email")
    @classmethod
    def valid_signup_email(cls, value: str) -> str:
        local, _, domain = value.rpartition("@")
        if not local or not domain or any(char.isspace() or ord(char) < 32 for char in value):
            raise ValueError("Enter a valid email address.")
        return value


class UserResponse(BaseModel):
    id: UUID
    email: str
    role: str
    customer_id: UUID | None
