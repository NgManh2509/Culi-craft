import asyncio
import sys
from pathlib import Path
from typing import Any

AGENT_DIR = Path(__file__).resolve().parent.parent
if str(AGENT_DIR) not in sys.path:
    sys.path.insert(0, str(AGENT_DIR))

from bridge_client import ActionResult, Position, WorldState, WorldTime
from core.agent_loop import AgentLoop
from core.memory import ConversationMem
from llm.types import LLMProviderError, LLMRes, ToolCall


class FakeBridge:
    def __init__(self, action_results: dict[str, ActionResult] | None = None) -> None:
        self.action_results = action_results or {}
        self.executed: list[tuple[str, dict[str, Any]]] = []
        self.chats: list[str] = []
        self.stopped_calls = 0

    async def get_state(self) -> WorldState:
        return WorldState(
            username="MinebotAI",
            mcVersion="1.21.1",
            health=20,
            food=20,
            position=Position(x=10, y=70, z=20),
            time=WorldTime(timeOfDay=6000, isDay=True),
        )

    async def execute_action(self, action: str, args: dict[str, Any] | None = None) -> ActionResult:
        self.executed.append((action, args or {}))
        return self.action_results.get(action, ActionResult(ok=True, action=action))

    async def send_chat(self, message: str) -> dict[str, Any]:
        self.chats.append(message)
        return {"ok": True, "sent": message}

    async def stop(self) -> dict[str, Any]:
        self.stopped_calls += 1
        return {"ok": True}


class SequenceRouter:
    def __init__(self, responses: list[LLMRes | Exception]) -> None:
        self._responses = list(responses)
        self.calls = 0

    async def generate(self, messages, system_prompt="", tools=None) -> LLMRes:
        self.calls += 1
        item = self._responses.pop(0)
        if isinstance(item, Exception):
            raise item
        return item


def test_memory_trims_cleanly_starting_on_user_turn():
    mem = ConversationMem(max_mess=4)
    mem.add_user("lệnh 1", sender="QuyenBiNqu")
    mem.add_assistant(tool_calls=[ToolCall(id="c1", name="scan_nearby", arguments={})])
    mem.add_tool_result("c1", "scan_nearby", {"ok": True, "blocks": []})
    mem.add_assistant(text="không có gỗ")
    mem.add_user("lệnh 2", sender="QuyenBiNqu")
    mem.add_assistant(text="ok đang đi")

    msgs = mem.get_messages()
    assert len(msgs) <= 4
    assert msgs[0]["role"] == "user"
    assert msgs[-1]["content"] == "ok đang đi"


def test_agent_loop_multi_step_scan_then_go_to_player():
    bridge = FakeBridge(
        action_results={
            "scan_nearby": ActionResult(ok=True, action="scan_nearby", blocks=[{"name": "oak_log"}]),
            "go_to_player": ActionResult(ok=True, action="go_to_player", message="Đã đến!"),
        }
    )
    router = SequenceRouter(
        [
            LLMRes(
                text="",
                tool_calls=[ToolCall(id="t1", name="scan_nearby", arguments={"target": "wood"})],
                provider="gemini",
                model="fake",
            ),
            LLMRes(
                text="",
                tool_calls=[ToolCall(id="t2", name="go_to_player", arguments={"playerName": "QuyenBiNqu"})],
                provider="gemini",
                model="fake",
            ),
            LLMRes(
                text="Quanh đây có gỗ sồi, mình đã chạy lại báo cáo rồi!",
                tool_calls=[],
                provider="gemini",
                model="fake",
            ),
        ]
    )
    loop = AgentLoop(bridge=bridge, router=router)

    reply = asyncio.run(loop.run("quanh đây có gỗ không, xem rồi chạy lại báo cáo nhé", sender="QuyenBiNqu"))

    assert router.calls == 3
    assert bridge.executed == [
        ("scan_nearby", {"target": "wood"}),
        ("go_to_player", {"playerName": "QuyenBiNqu"}),
    ]
    assert "gỗ sồi" in reply
    assert bridge.chats == [reply]


def test_agent_loop_stops_early_when_action_stopped():
    bridge = FakeBridge(
        action_results={
            "go_to_player": ActionResult(ok=False, stopped=True, action="go_to_player", error="Stopped"),
        }
    )
    router = SequenceRouter(
        [
            LLMRes(
                text="",
                tool_calls=[
                    ToolCall(id="t1", name="go_to_player", arguments={"playerName": "QuyenBiNqu"}),
                    ToolCall(id="t2", name="scan_nearby", arguments={}),
                ],
                provider="gemini",
                model="fake",
            ),
        ]
    )
    loop = AgentLoop(bridge=bridge, router=router)

    reply = asyncio.run(loop.run("chạy lại rồi quét gỗ", sender="QuyenBiNqu"))

    assert reply == "Đã dừng nhiệm vụ."
    assert len(bridge.executed) == 1  # Tool thứ 2 không chạy vì tool 1 đã bị dừng
    # Bộ nhớ vẫn ghi đủ tool_result cho cả t1 lẫn t2 để không hỏng lượt sau
    tool_msgs = [m for m in loop.memory.get_messages() if m["role"] == "tool"]
    assert [m["tool_call_id"] for m in tool_msgs] == ["t1", "t2"]


def test_agent_loop_respects_max_steps_and_handles_llm_error():
    bridge = FakeBridge()
    infinite_tool_res = LLMRes(
        text="",
        tool_calls=[ToolCall(id="t1", name="explore", arguments={"distance": 8})],
        provider="gemini",
        model="fake",
    )
    router = SequenceRouter([infinite_tool_res, infinite_tool_res])
    loop = AgentLoop(bridge=bridge, router=router, max_steps=2)

    reply = asyncio.run(loop.run("đi mãi đi", sender="QuyenBiNqu"))
    assert "giới hạn 2 bước" in reply
    assert router.calls == 2

    err_router = SequenceRouter([LLMProviderError("API down", provider="router", retryable=False)])
    err_loop = AgentLoop(bridge=bridge, router=err_router)
    err_reply = asyncio.run(err_loop.run("xin chào", sender="QuyenBiNqu"))
    assert "AI đang gặp lỗi" in err_reply
