import json
from typing import Any
from llm.types import ToolCall

class ConversationMem:
    def __init__(self, max_mess: int = 40) -> None:
        self.max_mess = max(8, max_mess)
        self._messages: list[dict[str, Any]] = []

    def add_user(self, content: str, sender: str = "") -> None:
        text = f"[{sender}] {content}" if sender else content
        self._messages.append({"role": "user", "content": text})
        self._trim()

    def add_assistant(
        self,
        text: str = "",
        tool_calls: list[ToolCall] | None = None,
        thought_signatures: list[str] | None = None,
    ) -> None:
        msg: dict[str, Any] = {"role": "assistant", "content": text or ""}
        if tool_calls:
            msg["tool_calls"] = [
                {"id": tc.id, "name": tc.name, "arguments": tc.arguments}
                for tc in tool_calls
            ]
        if thought_signatures:
            msg["thought_signatures"] = list(thought_signatures)
        self._messages.append(msg)
        self._trim()

    def add_tool_result(self, tool_call_id: str, name: str, result: Any) -> None:
        if isinstance(result, str):
            content = result
        else:
            data = result.model_dump() if hasattr(result, "model_dump") else result
            content = json.dumps(data, ensure_ascii=False)
        self._messages.append(
            {
                "role": "tool",
                "tool_call_id": tool_call_id,
                "name": name,
                "content": content,
            }
        )
        self._trim()

    def _trim(self) -> None:
        if len(self._messages) <= self.max_mess:
            return

        last_user_idx = -1
        for i in range(len(self._messages) - 1, -1, -1):
            if self._messages[i].get("role") == "user":
                last_user_idx = i
                break

        trimmed = self._messages[-self.max_mess:]
        while trimmed and trimmed[0].get("role") != "user":
            trimmed.pop(0)

        if not trimmed and last_user_idx >= 0:
            tail = self._messages[-(self.max_mess - 1):]
            while tail and tail[0].get("role") == "tool":
                tail.pop(0)
            trimmed = [self._messages[last_user_idx], *tail]

        self._messages = trimmed

    def get_messages(self) -> list[dict[str, Any]]:
        return list(self._messages)

    def clear(self) -> None:
        self._messages.clear()