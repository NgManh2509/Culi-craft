import time
from typing import Any, Protocol

from config import LLM_COOLDOWN_SECONDS, LLM_PRIMARY
from llm.gemini_provider import GeminiProvider
from llm.groq_provider import GroqProvider
from llm.types import LLMProviderError, LLMRes
from tools import TOOLS, ToolSpec


class LLMProvider(Protocol):
    name: str
    model: str

    async def generate(
        self,
        messages: list[dict[str, Any]],
        system_prompt: str = "",
        tools: tuple[ToolSpec, ...] | None = TOOLS,
    ) -> LLMRes: ...


class LLMRouter:

    def __init__(
        self,
        primary: LLMProvider | None = None,
        fallback: LLMProvider | None = None,
        cooldown_seconds: int = LLM_COOLDOWN_SECONDS,
    ) -> None:
        if primary is None and fallback is None:
            gemini = GeminiProvider()
            groq = GroqProvider()
            if LLM_PRIMARY == "groq":
                self.providers: list[LLMProvider] = [groq, gemini]
            else:
                self.providers = [gemini, groq]
        else:
            self.providers = [p for p in (primary, fallback) if p is not None]

        self.cooldown_seconds = cooldown_seconds
        self._cooldown_until: dict[str, float] = {}

    def _is_in_cooldown(self, provider_name: str) -> bool:
        until = self._cooldown_until.get(provider_name, 0.0)
        return time.monotonic() < until

    def _mark_cooldown(self, provider_name: str) -> None:
        self._cooldown_until[provider_name] = time.monotonic() + self.cooldown_seconds

    def _ordered_providers(self) -> list[LLMProvider]:
        ready = [p for p in self.providers if not self._is_in_cooldown(p.name)]
        cooling = [p for p in self.providers if self._is_in_cooldown(p.name)]
        return ready + cooling

    async def generate(
        self,
        messages: list[dict[str, Any]],
        system_prompt: str = "",
        tools: tuple[ToolSpec, ...] | None = TOOLS,
    ) -> LLMRes:
        errors: list[str] = []

        for provider in self._ordered_providers():
            try:
                return await provider.generate(
                    messages=messages,
                    system_prompt=system_prompt,
                    tools=tools,
                )
            except LLMProviderError as err:
                errors.append(f"{provider.name}: {err}")
                if err.is_rate_limit:
                    self._mark_cooldown(provider.name)
                    print(
                        f"[LLM Router] {provider.name} dính 429 -> cooldown {self.cooldown_seconds}s, "
                        "chuyển sang provider dự phòng..."
                    )
                else:
                    print(f"[LLM Router] {provider.name} lỗi ({err}) -> thử provider dự phòng...")

                if not err.retryable:
                    break

        raise LLMProviderError(
            "Tất cả LLM provider đều thất bại: " + " | ".join(errors),
            provider="router",
            retryable=False,
        )