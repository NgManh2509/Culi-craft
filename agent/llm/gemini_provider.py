import json
from typing import Any

from google import genai

from config import GEMINI_API_KEY, GEMINI_MODEL, LLM_TEMPERATURE, LLM_TIMEOUT_SECONDS
from llm.types import LLMProviderError, LLMRes, ToolCall
from tools import TOOLS, ToolSpec, to_gemini_tools, validate_tool_call


class GeminiProvider:
    name = "gemini"

    def __init__(
        self,
        api_key: str | None = None,
        model: str | None = None,
        temperature: float | None = None,
        timeout: float | None = None,
    ) -> None:
        self.api_key = (api_key if api_key is not None else GEMINI_API_KEY).strip()
        self.model = (model if model is not None else GEMINI_MODEL).strip()
        self.temperature = LLM_TEMPERATURE if temperature is None else temperature
        self.timeout = LLM_TIMEOUT_SECONDS if timeout is None else timeout
        self._client = genai.Client(api_key=self.api_key) if self.api_key else None

    @staticmethod
    def _format_input(messages: list[dict[str, Any]]) -> list[dict[str, Any]]:
        steps: list[dict[str, Any]] = []
        unsigned_call_ids: set[str] = set()

        for msg in messages:
            role = msg.get("role", "user")
            content_text = str(msg.get("content") or "")

            if role == "user":
                steps.append(
                    {
                        "type": "user_input",
                        "content": [{"type": "text", "text": content_text}],
                    }
                )
            elif role == "assistant":
                tool_calls = msg.get("tool_calls") or []
                thought_sigs = msg.get("thought_signatures") or []

                if tool_calls and not thought_sigs:
                    parts: list[str] = []
                    if content_text:
                        parts.append(content_text)
                    for tc in tool_calls:
                        unsigned_call_ids.add(str(tc.get("id", "")))
                        args_json = json.dumps(tc.get("arguments", {}), ensure_ascii=False)
                        parts.append(f"[Previous tool call] {tc.get('name', '')}({args_json})")
                    steps.append(
                        {
                            "type": "model_output",
                            "content": [{"type": "text", "text": "\n".join(parts)}],
                        }
                    )
                    continue

                for sig in thought_sigs:
                    steps.append(
                        {
                            "type": "thought",
                            "signature": sig,
                        }
                    )
                if content_text:
                    steps.append(
                        {
                            "type": "model_output",
                            "content": [{"type": "text", "text": content_text}],
                        }
                    )
                for tc in tool_calls:
                    steps.append(
                        {
                            "type": "function_call",
                            "id": tc["id"],
                            "name": tc["name"],
                            "arguments": tc.get("arguments", {}),
                        }
                    )
            elif role == "tool":
                call_id = str(msg.get("tool_call_id", ""))
                tool_name = str(msg.get("name", ""))
                if call_id in unsigned_call_ids:
                    steps.append(
                        {
                            "type": "user_input",
                            "content": [
                                {
                                    "type": "text",
                                    "text": f"[Previous tool result for {tool_name}]: {content_text}",
                                }
                            ],
                        }
                    )
                else:
                    steps.append(
                        {
                            "type": "function_result",
                            "call_id": call_id,
                            "name": tool_name,
                            "result": content_text,
                        }
                    )

        return steps

    @staticmethod
    def _extract_thought_signatures(steps: Any) -> list[str]:
        signatures: list[str] = []
        if not steps:
            return signatures

        for step in steps:
            if getattr(step, "type", None) != "thought":
                continue
            sig = getattr(step, "signature", None)
            if isinstance(sig, str) and sig:
                signatures.append(sig)

        return signatures

    def _parse_tool_calls(self, steps: Any) -> list[ToolCall]:
        parsed: list[ToolCall] = []
        if not steps:
            return parsed

        for idx, step in enumerate(steps):
            if getattr(step, "type", None) != "function_call":
                continue

            func_name = getattr(step, "name", "")
            raw_args = getattr(step, "arguments", None)
            args = dict(raw_args) if isinstance(raw_args, dict) else {}

            ok, error_msg = validate_tool_call(func_name, args)
            if not ok:
                raise LLMProviderError(
                    f"Gemini gọi tool không hợp lệ: {error_msg}",
                    provider=self.name,
                )

            call_id = getattr(step, "id", None) or f"gemini_call_{idx}"
            parsed.append(ToolCall(id=call_id, name=func_name, arguments=args))

        return parsed

    async def generate(
        self,
        messages: list[dict[str, Any]],
        system_prompt: str = "",
        tools: tuple[ToolSpec, ...] | None = TOOLS,
    ) -> LLMRes:
        if self._client is None:
            raise LLMProviderError("Chưa cấu hình GEMINI_API_KEY.", provider=self.name)

        kwargs: dict[str, Any] = {
            "model": self.model,
            "input": self._format_input(messages),
            "generation_config": {"temperature": self.temperature},
            "store": False,
            "timeout": self.timeout,
        }
        if system_prompt:
            kwargs["system_instruction"] = system_prompt
        if tools:
            kwargs["tools"] = to_gemini_tools(tools)

        try:
            interaction = await self._client.aio.interactions.create(**kwargs)
        except Exception as err:
            status_code = getattr(err, "code", None) or getattr(err, "status_code", None)
            err_text = str(err)
            is_rate_limit = (
                status_code == 429
                or "429" in err_text
                or "RESOURCE_EXHAUSTED" in err_text.upper()
            )
            raise LLMProviderError(
                f"Lỗi gọi Gemini API: {err_text}",
                provider=self.name,
                is_rate_limit=is_rate_limit,
            ) from err

        raw_steps = getattr(interaction, "steps", None)
        tool_calls = self._parse_tool_calls(raw_steps)
        thought_signatures = self._extract_thought_signatures(raw_steps)
        text = (getattr(interaction, "output_text", None) or "").strip()
        return LLMRes(
            text=text,
            tool_calls=tool_calls,
            thought_signatures=thought_signatures,
            provider=self.name,
            model=self.model,
        )