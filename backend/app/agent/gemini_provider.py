"""Manual, provider-neutral Gemini tool calling adapter."""

import asyncio
import json
from uuid import uuid4

import httpx
from google import genai
from google.genai import errors as genai_errors, types
from pydantic import ValidationError

from backend.app.agent.contracts import FinishProposal
from backend.app.agent.openai_provider import FINISH_TOOL
from backend.app.agent.provider import FunctionSpec, ProposedCall, ProviderError, ProviderTurn
from backend.app.core.config import Settings


class GeminiProvider:
    provider_id = "gemini"

    def __init__(self, settings: Settings, *, client=None) -> None:
        self.settings = settings
        self.model = settings.GEMINI_MODEL
        self._client = client
        self._owned_client = client is None

    def _client_for_call(self):
        if self._client is not None:
            return self._client
        secret = self.settings.GEMINI_API_KEY
        key = secret.get_secret_value().strip() if secret else ""
        if not key:
            raise ProviderError("GEMINI_NOT_CONFIGURED")
        self._client = genai.Client(
            api_key=key,
            http_options=types.HttpOptions(
                timeout=30000,
                retry_options=types.HttpRetryOptions(attempts=1),
            ),
        )
        return self._client

    async def aclose(self) -> None:
        if self._client is not None and self._owned_client:
            await self._client.aio.aclose()
            self._client.close()
            self._client = None

    async def decide(self, *, messages: list[dict], tools: tuple[FunctionSpec, ...], timeout: float) -> ProviderTurn:
        client = self._client_for_call()
        specs = (*tools, FunctionSpec(
            FINISH_TOOL,
            "Propose a terminal outcome. Cite successful tool evidence IDs when proposing completion.",
            FinishProposal.model_json_schema(),
        ))
        declarations = []
        allowed = {item.name for item in specs}
        for spec in specs:
            try:
                declarations.append(types.FunctionDeclaration(
                    name=spec.name, description=spec.description,
                    parameters_json_schema=spec.parameters,
                ))
            except (TypeError, ValueError, ValidationError):
                raise ProviderError("INVALID_PROVIDER_RESPONSE") from None
        contents, system_instruction = self._translate_messages(messages, allowed)
        config = types.GenerateContentConfig(
            system_instruction=system_instruction,
            tools=[types.Tool(function_declarations=declarations)],
            tool_config=types.ToolConfig(function_calling_config=types.FunctionCallingConfig(mode="ANY")),
            automatic_function_calling=types.AutomaticFunctionCallingConfig(disable=True),
            max_output_tokens=self.settings.GEMINI_MAX_OUTPUT_TOKENS,
            temperature=0,
            http_options=types.HttpOptions(
                timeout=max(1, int(timeout * 1000)),
                retry_options=types.HttpRetryOptions(attempts=1),
            ),
        )
        try:
            response = await asyncio.wait_for(
                client.aio.models.generate_content(model=self.model, contents=contents, config=config),
                timeout=timeout,
            )
        except asyncio.CancelledError:
            raise
        except TimeoutError:
            raise ProviderError("PROVIDER_TIMEOUT") from None
        except (httpx.TimeoutException, TimeoutError):
            raise ProviderError("PROVIDER_TIMEOUT") from None
        except (httpx.HTTPError, OSError):
            raise ProviderError("GEMINI_UNAVAILABLE") from None
        except genai_errors.APIError as exc:
            raise ProviderError(_classify_google_error(exc)) from None
        except ProviderError:
            raise
        except Exception:
            raise ProviderError("PROVIDER_ERROR") from None

        candidates = getattr(response, "candidates", None) or []
        if not candidates:
            prompt_feedback = getattr(response, "prompt_feedback", None)
            if getattr(prompt_feedback, "block_reason", None):
                raise ProviderError("GEMINI_SAFETY_BLOCKED")
            raise ProviderError("INVALID_PROVIDER_RESPONSE")
        candidate = candidates[0]
        finish_reason = str(getattr(candidate, "finish_reason", "") or "").upper()
        if "SAFETY" in finish_reason or "BLOCK" in finish_reason:
            raise ProviderError("GEMINI_SAFETY_BLOCKED")
        if "MAX_TOKENS" in finish_reason or "LENGTH" in finish_reason:
            raise ProviderError("INVALID_PROVIDER_RESPONSE")
        parts = getattr(getattr(candidate, "content", None), "parts", None) or []
        calls = []
        protocol_parts = []
        for part in parts:
            function_call = getattr(part, "function_call", None)
            if function_call is None:
                # Keep opaque continuation signatures only; never checkpoint model thought text.
                signature = getattr(part, "thought_signature", None)
                if signature:
                    protocol_parts.append(types.Part(thought_signature=signature).model_dump(
                        mode="json", exclude_none=True,
                    ))
                continue
            name = getattr(function_call, "name", None)
            arguments = getattr(function_call, "args", None)
            if not isinstance(name, str) or name not in allowed or not isinstance(arguments, dict):
                raise ProviderError("INVALID_PROVIDER_RESPONSE")
            call_id = getattr(function_call, "id", None) or f"gemini_{uuid4().hex}"
            calls.append((call_id, name, json.dumps(arguments, separators=(",", ":"))))
            try:
                raw = part.model_dump(mode="json", by_alias=False, exclude_none=True)
            except Exception:
                raw = {"function_call": {"name": name, "args": arguments}}
                if getattr(function_call, "id", None):
                    raw["function_call"]["id"] = function_call.id
                if getattr(part, "thought_signature", None):
                    raw["thought_signature"] = part.thought_signature
            # Allow only function-call payload and its opaque signature across a checkpoint.
            protocol_parts.append({key: raw[key] for key in ("function_call", "thought_signature") if key in raw})
        if not calls:
            raise ProviderError("INVALID_PROVIDER_RESPONSE")
        usage_meta = getattr(response, "usage_metadata", None)
        usage = None
        if usage_meta is not None:
            usage = {
                "prompt_tokens": getattr(usage_meta, "prompt_token_count", None),
                "completion_tokens": getattr(usage_meta, "candidates_token_count", None),
                "total_tokens": getattr(usage_meta, "total_token_count", None),
            }
        if calls[0][1] == FINISH_TOOL:
            if len(calls) != 1:
                raise ProviderError("INVALID_PROVIDER_RESPONSE")
            try:
                finish = FinishProposal.model_validate_json(calls[0][2])
            except ValidationError:
                raise ProviderError("INVALID_PROVIDER_RESPONSE") from None
            return ProviderTurn(finish=finish, usage=usage)
        if any(name == FINISH_TOOL for _, name, _ in calls):
            raise ProviderError("INVALID_PROVIDER_RESPONSE")
        proposed = tuple(
            ProposedCall(call_id, name, arguments, protocol_parts if index == 0 else None)
            for index, (call_id, name, arguments) in enumerate(calls)
        )
        return ProviderTurn(calls=proposed, usage=usage)

    @staticmethod
    def _translate_messages(messages: list[dict], allowed: set[str]):
        system = "\n\n".join(str(m.get("content", "")) for m in messages if m.get("role") == "system")
        contents = []
        call_names: dict[str, str] = {
            entry.get("id"): entry.get("function", {}).get("name")
            for message in messages if message.get("role") == "assistant"
            for entry in message.get("tool_calls", [])
            if entry.get("id") and entry.get("function", {}).get("name")
        }
        for message in messages:
            role = message.get("role")
            if role == "user":
                contents.append(types.Content(role="user", parts=[types.Part.from_text(text=str(message.get("content", "")))]))
            elif role == "assistant" and message.get("gemini_parts"):
                contents.append(types.Content(role="model", parts=[
                    types.Part.model_validate(part) for part in message["gemini_parts"]
                ]))
                for p in message["gemini_parts"]:
                    fc = p.get("function_call", {})
                    if fc.get("name") in allowed and fc.get("id"):
                        call_names[fc["id"]] = fc["name"]
            elif role == "assistant":
                # Synthetic OpenAI-shaped records carry no Gemini continuation state.
                continue
            elif role == "tool":
                call_id = message.get("tool_call_id", "")
                name = message.get("name") or call_names.get(call_id)
                if not name:
                    raise ProviderError("INVALID_PROVIDER_RESPONSE")
                if not name or name not in allowed:
                    raise ProviderError("INVALID_PROVIDER_RESPONSE")
                try:
                    result = json.loads(message.get("content", "{}"))
                except (TypeError, json.JSONDecodeError):
                    raise ProviderError("INVALID_PROVIDER_RESPONSE") from None
                response = {"result": result}
                part = types.Part(function_response=types.FunctionResponse(
                    name=name, response=response,
                    id=call_id if not call_id.startswith("gemini_") else None,
                ))
                contents.append(types.Content(role="tool", parts=[part]))
        if not contents:
            raise ProviderError("INVALID_PROVIDER_RESPONSE")
        return contents, system


def _classify_google_error(exc: Exception) -> str:
    status = getattr(exc, "code", None)
    message = str(getattr(exc, "message", "") or "").lower()
    if status in (401, 403):
        return "GEMINI_AUTH_ERROR"
    if status == 404:
        return "GEMINI_MODEL_UNAVAILABLE"
    if status == 429:
        return "GEMINI_QUOTA_EXHAUSTED" if any(
            term in message for term in ("daily", "quota", "billing", "exhausted", "limit: 0")
        ) else "GEMINI_RATE_LIMITED"
    if status == 400:
        return "GEMINI_INVALID_REQUEST"
    if isinstance(status, int) and status >= 500:
        return "GEMINI_UNAVAILABLE"
    return "PROVIDER_ERROR"
