import asyncio
import sys
from pathlib import Path

import pytest

AGENT_DIR = Path(__file__).resolve().parent.parent
if str(AGENT_DIR) not in sys.path:
    sys.path.insert(0, str(AGENT_DIR))

from llm.prompt import build_sys_prompt
from llm.router import LLMRouter
from llm.types import LLMProviderError, LLMRes, ToolCall
from tools import to_gemini_tools, to_groq_tools, validate_tool_call


class FakeProvider:
    def __init__(self, name: str, response: LLMRes | None = None, error: LLMProviderError | None = None):
        self.name = name
        self.model = f"fake-{name}"
        self.response = response
        self.error = error
        self.call_count = 0

    async def generate(self, messages, system_prompt="", tools=None) -> LLMRes:
        self.call_count += 1
        if self.error is not None:
            raise self.error
        assert self.response is not None
        return self.response


def test_tool_schema_converters_and_validation():
    gemini_tools = to_gemini_tools()
    groq_tools = to_groq_tools()

    assert len(gemini_tools) == len(groq_tools) == 4
    assert gemini_tools[0]["type"] == "function"
    assert "name" in gemini_tools[0] and "parameters" in gemini_tools[0]
    assert groq_tools[0]["type"] == "function"
    assert "function" in groq_tools[0]

    assert validate_tool_call("go_to_player", {"playerName": "QuyenBiNqu"}) == (True, None)
    assert validate_tool_call("go_to_player", {})[0] is False
    assert validate_tool_call("fake_tool", {})[0] is False


def test_build_sys_prompt_with_state():
    prompt = build_sys_prompt(state={"health": 20, "food": 18}, owner_username="QuyenBiNqu")
    assert "QuyenBiNqu" in prompt
    assert '"health": 20' in prompt


def test_router_uses_primary_when_healthy():
    expected = LLMRes(
        text="",
        tool_calls=[ToolCall(id="1", name="go_to_player", arguments={"playerName": "QuyenBiNqu"})],
        provider="gemini",
        model="fake-gemini",
    )
    primary = FakeProvider("gemini", response=expected)
    fallback = FakeProvider("groq", response=LLMRes(text="backup", provider="groq"))
    router = LLMRouter(primary=primary, fallback=fallback)

    res = asyncio.run(router.generate([{"role": "user", "content": "lại đây"}]))
    assert res.provider == "gemini"
    assert primary.call_count == 1
    assert fallback.call_count == 0


def test_router_fallbacks_on_error():
    primary = FakeProvider("gemini", error=LLMProviderError("timeout", provider="gemini"))
    fallback = FakeProvider("groq", response=LLMRes(text="ok", provider="groq", model="fake-groq"))
    router = LLMRouter(primary=primary, fallback=fallback)

    res = asyncio.run(router.generate([{"role": "user", "content": "hello"}]))
    assert res.provider == "groq"
    assert primary.call_count == 1
    assert fallback.call_count == 1


def test_router_fallbacks_and_applies_cooldown_on_429():
    primary = FakeProvider(
        "gemini",
        error=LLMProviderError("429 quota", provider="gemini", is_rate_limit=True),
    )
    fallback = FakeProvider(
        "groq",
        response=LLMRes(
            text="",
            tool_calls=[ToolCall(id="2", name="go_to_player", arguments={"playerName": "QuyenBiNqu"})],
            provider="groq",
            model="fake-groq",
        ),
    )
    router = LLMRouter(primary=primary, fallback=fallback, cooldown_seconds=60)

    res1 = asyncio.run(router.generate([{"role": "user", "content": "lại đây"}]))
    res2 = asyncio.run(router.generate([{"role": "user", "content": "lại đây lần 2"}]))

    assert res1.provider == "groq"
    assert res2.provider == "groq"
    assert primary.call_count == 1
    assert fallback.call_count == 2


def test_router_raises_when_all_providers_fail():
    primary = FakeProvider("gemini", error=LLMProviderError("err 1", provider="gemini"))
    fallback = FakeProvider("groq", error=LLMProviderError("err 2", provider="groq"))
    router = LLMRouter(primary=primary, fallback=fallback)

    with pytest.raises(LLMProviderError) as exc_info:
        asyncio.run(router.generate([{"role": "user", "content": "hello"}]))
    assert "gemini" in str(exc_info.value) and "groq" in str(exc_info.value)