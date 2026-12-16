from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StringConstraints
from typing import Annotated


class ExecutionCreate(BaseModel):
    request: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4000)]


class ExecutionView(BaseModel):
    execution_id: UUID
    customer_id: UUID
    status: str
    request: str
    current_step: str
    iterations: int
    tool_calls: int
    created_at: datetime
    updated_at: datetime
    approval_id: UUID | None = None
    final_response: str | None = None


class ExecutionPage(BaseModel):
    items: list[ExecutionView]
    limit: int
    offset: int
    total: int


class DecisionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    reason: Annotated[str, StringConstraints(strip_whitespace=True, max_length=1000)] = ""
