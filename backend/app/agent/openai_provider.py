from openai import APIError, APITimeoutError, AsyncOpenAI
from pydantic import ValidationError

from backend.app.agent.contracts import FinishProposal
from backend.app.agent.provider import FunctionSpec, ProposedCall, ProviderError, ProviderTurn
from backend.app.core.config import Settings


FINISH_TOOL = "finish_resolution"


class OpenAIProvider:
    provider_id = "openai"
    def __init__(self, settings: Settings, *, client: AsyncOpenAI | None = None) -> None:
        self._settings = settings
        self._client = client
        self.model = settings.OPENAI_MODEL

    async def decide(
        self, *, messages: list[dict], tools: tuple[FunctionSpec, ...], timeout: float
    ) -> ProviderTurn:
        if self._client is not None:
            return await self._decide(self._client, messages, tools, timeout)

        secret = self._settings.OPENAI_API_KEY
        key = secret.get_secret_value().strip() if secret is not None else ""
        if not key:
            raise ProviderError("OPENAI_NOT_CONFIGURED")
        async with AsyncOpenAI(api_key=key, max_retries=0) as client:
            return await self._decide(client, messages, tools, timeout)

    async def _decide(
        self, client: AsyncOpenAI, messages: list[dict], tools: tuple[FunctionSpec, ...], timeout: float
    ) -> ProviderTurn:
        specs = (*tools, FunctionSpec(
            FINISH_TOOL,
            "Propose a terminal outcome. Cite successful tool evidence IDs when proposing completion.",
            FinishProposal.model_json_schema(),
        ))
        try:
            completion = await client.chat.completions.create(
                model=self._settings.OPENAI_MODEL,
                messages=messages,
                tools=[{
                    "type": "function",
                    "function": {
                        "name": spec.name, "description": spec.description,
                        "parameters": spec.parameters, "strict": False,
                    },
                } for spec in specs],
                tool_choice="required",
                parallel_tool_calls=False,
                max_completion_tokens=4096,
                store=False,
                timeout=timeout,
            )
        except APITimeoutError:
            raise ProviderError("PROVIDER_TIMEOUT") from None
        except APIError:
            raise ProviderError("PROVIDER_ERROR") from None

        calls = completion.choices[0].message.tool_calls if completion.choices else None
        if not calls or any(call.type != "function" for call in calls):
            raise ProviderError("INVALID_PROVIDER_RESPONSE")
        if any(call.function.name == FINISH_TOOL for call in calls):
            if len(calls) != 1:
                raise ProviderError("INVALID_PROVIDER_RESPONSE")
            try:
                finish = FinishProposal.model_validate_json(calls[0].function.arguments)
            except ValidationError:
                raise ProviderError("INVALID_PROVIDER_RESPONSE") from None
            return ProviderTurn(finish=finish)
        return ProviderTurn(calls=tuple(
            ProposedCall(call.id, call.function.name, call.function.arguments) for call in calls
        ))
