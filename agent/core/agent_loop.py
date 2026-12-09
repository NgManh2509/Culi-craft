import asyncio
from typing import Any
import httpx

from bridge_client import BridgeClient, BridgeError
from config import MAX_AGENT_STEPS, OWNER_USERNAME
from core.memory import ConversationMem
from llm.prompt import build_sys_prompt
from llm.router import LLMRouter
from llm.types import LLMProviderError
from tools import TOOLS

class AgentLoop:
    def __init__(self, bridge: BridgeClient, router: LLMRouter, memory: ConversationMem | None = None, max_steps: int = MAX_AGENT_STEPS) -> None:
        self.bridge = bridge
        self.router = router
        self.memory =  memory if memory is not None else ConversationMem()
        self.max_steps = max(1, max_steps)
        self._stop_event = asyncio.Event()

    async def request_stop(self, stop_bridge: bool = True) -> None:
        self._stop_event.set()
        if stop_bridge:
            try:
                await self.bridge.stop()
            except (BridgeError, httpx.HTTPError) as err:
                print(f"[AgentLoop] Lỗi khi gửi POST /stop: {err}")

    async def _safe_get_state(self) -> Any:
        try:
            return await self.bridge.get_state()
        except(BridgeError, httpx.HTTPError) as err:
            print(f"[Loop] không lấy được state : {err}")
            return None
    async def _safe_chat(self, text: str) -> None:
        cleaned = " ".join(text.split()).strip()
        if not cleaned:
            return
        if len(cleaned) > 220:
            cleaned = cleaned[:217] + "..."
        try:
            await self.bridge.send_chat(cleaned)
        except (BridgeError, httpx.HTTPError) as err:
            print(f"[AgentLoop] Không gửi được chat: {err}")
    
    async def _execute_tool_calls(self, tool_calls: list[Any]) -> bool:
        stopped = False
        for tc in tool_calls:
            if self._stop_event.is_set() or stopped:
                self.memory.add_tool_result(
                    tc.id,
                    tc.name,
                    {"ok": False, "stopped": True, "error": "Đã hủy theo yêu cầu người chơi."},
                )
                stopped = True
                continue

            print(f"[ReAct Tool] -> {tc.name}({tc.arguments})")
            try:
                action_res = await self.bridge.execute_action(tc.name, tc.arguments)
                self.memory.add_tool_result(tc.id, tc.name, action_res)
                if action_res.stopped:
                    stopped = True
            except asyncio.CancelledError:
                self.memory.add_tool_result(
                    tc.id,
                    tc.name,
                    {"ok": False, "stopped": True, "error": "Tác vụ đã bị hủy."},
                )
                raise
            except (BridgeError, httpx.HTTPError) as err:
                print(f"[ReAct Tool] Lỗi gọi Bridge ({tc.name}): {err}")
                self.memory.add_tool_result(
                    tc.id,
                    tc.name,
                    {"ok": False, "error": str(err)},
                )

        return stopped

    async def run(
        self,
        user_message: str,
        sender: str = "",
        announce: bool = True,
    ) -> str:
        self._stop_event.clear()
        target_owner = sender or OWNER_USERNAME
        self.memory.add_user(user_message, sender=sender)

        for step in range(1, self.max_steps + 1):
            if self._stop_event.is_set():
                return "Đã dừng nhiệm vụ."

            state = await self._safe_get_state()
            sys_prompt = build_sys_prompt(state=state, owner_username=target_owner)

            try:
                res = await self.router.generate(
                    messages=self.memory.get_messages(),
                    system_prompt=sys_prompt,
                    tools=TOOLS,
                )
            except LLMProviderError as err:
                msg = f"AI đang gặp lỗi, thử lại sau nhé ({err})"
                print(f"[ReAct Step {step}/{self.max_steps}] Lỗi LLM: {err}")
                if announce:
                    await self._safe_chat("AI đang gặp sự cố kết nối, bạn thử lại sau chút nhé!")
                return msg

            tool_names = [tc.name for tc in res.tool_calls]
            print(
                f"[ReAct Step {step}/{self.max_steps}] "
                f"({res.provider}/{res.model}) tools={tool_names} text={res.text!r}"
            )
            self.memory.add_assistant(text=res.text, tool_calls=res.tool_calls, thought_signatures=res.thought_signatures,)

            if not res.tool_calls:
                reply = res.text or "Xong rồi nhé!"
                if announce:
                    await self._safe_chat(reply)
                return reply

            was_stopped = await self._execute_tool_calls(res.tool_calls)
            if was_stopped or self._stop_event.is_set():
                return "Đã dừng nhiệm vụ."

        limit_msg = f"Đã đạt giới hạn {self.max_steps} bước, tạm dừng nhiệm vụ."
        print(f"[ReAct] {limit_msg}")
        if announce:
            await self._safe_chat(limit_msg)
        return limit_msg