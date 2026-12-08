import json
from typing import Any

import groq
from groq import AsyncGroq

from config import GROQ_API_KEY, GROQ_MODEL, LLM_TEMPERATURE, LLM_TIMEOUT_SECONDS
from llm.types import LLMProviderError, LLMRes, ToolCall
from tools import TOOLS, ToolSpec, to_groq_tools, validate_tool_call

class GroqProvider:
    name = "groq"
    def __init__(self, api_key: str | None = None, model: str| None = None, temperature: float | None = None, timeout: float | None = None,) -> None:
        self.api_key = (api_key if api_key is not None else GROQ_API_KEY).strip()
        self.model = (model if model is not None else GROQ_MODEL).strip()
        self.temperature = LLM_TEMPERATURE if temperature is None else temperature
        self.timeout = LLM_TIMEOUT_SECONDS if timeout is None else timeout
        self._client = (AsyncGroq(api_key=self.api_key, timeout=self.timeout)
            if self.api_key
            else None
        )

    @staticmethod
    def _format_messages(
        system_prompt: str,
        messages: list[dict[str, Any]],
    ) -> list[dict[str, Any]]:
        formatted: list[dict[str, Any]] = []
        if system_prompt:
            formatted.append({"role": "system", "content": system_prompt})

        for msg in messages:
            role = msg.get("role", "user")
            if role == "assistant" and msg.get("tool_calls"):
                groq_tool_calls = [
                    {
                        "id": tc["id"],
                        "type": "function",
                        "function": {
                            "name": tc["name"],
                            "arguments": json.dumps(tc.get("arguments", {}), ensure_ascii=False),
                        },
                    }
                    for tc in msg["tool_calls"]
                ]
                formatted.append(
                    {
                        "role": "assistant",
                        "content": msg.get("content") or "",
                        "tool_calls": groq_tool_calls,
                    }
                )
            elif role == "tool":
                formatted.append(
                    {
                        "role": "tool",
                        "tool_call_id": msg.get("tool_call_id", ""),
                        "name": msg.get("name", ""),
                        "content": str(msg.get("content", "")),
                    }
                )
            else:
                formatted.append({"role": role, "content": str(msg.get("content", ""))})

        return formatted

    def _parse_tool_calls(self, raw_tool_calls: Any) -> list[ToolCall]:
        parsed: list[ToolCall] = []
        if not raw_tool_calls:
            return parsed

        for tc in raw_tool_calls:
            func_name = tc.function.name
            raw_args = tc.function.arguments or "{}"
            try:
                args = json.loads(raw_args)
            except json.JSONDecodeError as err:
                raise LLMProviderError(
                    f"Groq trả về JSON tham số tool không hợp lệ ({func_name}): {err}",
                    provider=self.name,
                ) from err

            ok, error_msg = validate_tool_call(func_name, args)
            if not ok:
                raise LLMProviderError(
                    f"Groq gọi tool không hợp lệ: {error_msg}",
                    provider=self.name,
                )

            parsed.append(ToolCall(id=tc.id, name=func_name, arguments=args))

        return parsed

    async def generate(
        self,
        messages: list[dict[str, Any]],
        system_prompt: str = "",
        tools: tuple[ToolSpec, ...] | None = TOOLS,
    ) -> LLMRes:
        if self._client is None:
            raise LLMProviderError("Chưa cấu hình GROQ_API_KEY.", provider=self.name)

        kwargs: dict[str, Any] = {
            "model": self.model,
            "messages": self._format_messages(system_prompt, messages),
            "temperature": self.temperature,
        }
        if tools:
            kwargs["tools"] = to_groq_tools(tools)
            kwargs["tool_choice"] = "auto"

        try:
            completion = await self._client.chat.completions.create(**kwargs)
        except groq.RateLimitError as err:
            raise LLMProviderError(
                f"Groq dính giới hạn tốc độ (429): {err}",
                provider=self.name,
                is_rate_limit=True,
            ) from err
        except (
            groq.APITimeoutError,
            groq.APIConnectionError,
            groq.InternalServerError,
            groq.BadRequestError,
            groq.AuthenticationError,
            groq.APIStatusError,
            groq.GroqError,
        ) as err:
            raise LLMProviderError(
                f"Lỗi gọi Groq API: {err}",
                provider=self.name,
            ) from err

        choice = completion.choices[0].message
        tool_calls = self._parse_tool_calls(choice.tool_calls)
        return LLMRes(
            text=(choice.content or "").strip(),
            tool_calls=tool_calls,
            provider=self.name,
            model=self.model,
        )
    