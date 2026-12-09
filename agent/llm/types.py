from dataclasses import dataclass, field
from typing import Any

@dataclass(frozen=True)
class ToolCall:
    id:str
    name: str
    arguments: dict[str, Any]

@dataclass(frozen=True)
class LLMRes:
    text: str
    tool_calls: list[ToolCall] = field(default_factory=list)
    thought_signatures: list[str] = field(default_factory=list)
    provider: str = ""
    model: str = ""

class LLMProviderError(RuntimeError):

    def __init__(
        self,
        message: str,
        *,
        provider: str,
        is_rate_limit: bool = False,
        retryable: bool = True,
    ) -> None:
        super().__init__(message)
        self.provider = provider
        self.is_rate_limit = is_rate_limit
        self.retryable = retryable