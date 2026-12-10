from dataclasses import dataclass
from typing import Protocol

from backend.app.agent.contracts import FinishProposal


@dataclass(frozen=True)
class ProposedCall:
    call_id: str
    name: str
    arguments: str
    provider_metadata: dict | None = None


@dataclass(frozen=True)
class ProviderTurn:
    calls: tuple[ProposedCall, ...] = ()
    finish: FinishProposal | None = None
    usage: dict | None = None


@dataclass(frozen=True)
class FunctionSpec:
    name: str
    description: str
    parameters: dict


class ProviderError(Exception):
    """Provider failure described by a safe, stable error code."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


class ModelProvider(Protocol):
    async def decide(
        self, *, messages: list[dict], tools: tuple[FunctionSpec, ...], timeout: float
    ) -> ProviderTurn: ...
