import asyncio
from collections.abc import AsyncIterator
from typing import Any

import httpx
import websockets
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from websockets.exceptions import WebSocketException

from config import BRIDGE_BASE_URL, BRIDGE_WS_URL


class BridgeError(RuntimeError):
    """Lỗi nghiệp vụ hoặc phản hồi không hợp lệ từ Node.js Bridge."""


class Position(BaseModel):
    x: float
    y: float
    z: float


class ItemStack(BaseModel):
    name: str
    count: int


class WorldTime(BaseModel):
    timeOfDay: int = 0
    isDay: bool = True


class NearbyPlayer(BaseModel):
    username: str
    distance: float
    position: Position

class NearbyEntity(BaseModel):
    name: str
    type: str = "unknown"
    kind: str = ""
    distance: float
    position: Position


class NearbyItem(BaseModel):
    name: str
    count: int = 1
    distance: float
    position: Position


class Equipment(BaseModel):
    head: str | None = None
    torso: str | None = None
    legs: str | None = None
    feet: str | None = None
    offHand: str | None = None


class WorldState(BaseModel):
    username: str
    mcVersion: str | None = None
    health: int
    food: int
    position: Position
    time: WorldTime
    heldItem: ItemStack | None = None
    equipment: Equipment = Field(default_factory=Equipment)
    inventory: list[ItemStack] = Field(default_factory=list)
    nearbyPlayers: list[NearbyPlayer] = Field(default_factory=list)
    nearbyBlocks: dict[str, int] = Field(default_factory=dict)
    nearbyEntities: list[NearbyEntity] = Field(default_factory=list)
    nearbyItems: list[NearbyItem] = Field(default_factory=list)


class BotHealth(BaseModel):
    connected: bool = False
    spawned: bool = False
    username: str = ""
    mcVersion: str | None = None
    host: str = ""
    port: int = 25565
    lastError: str | None = None
    position: Position | None = None


class HealthResponse(BaseModel):
    ok: bool = True
    bridge: str = "unknown"
    bot: BotHealth = Field(default_factory=BotHealth)


class ActionResult(BaseModel):
    model_config = ConfigDict(extra="allow")

    ok: bool = False
    action: str | None = None
    statusCode: int | None = None
    message: str | None = None
    error: str | None = None
    stopped: bool = False


class BridgeEvent(BaseModel):
    type: str
    timestamp: int = 0
    data: dict[str, Any] = Field(default_factory=dict)


class BridgeClient:
    """Async HTTP & WebSocket client kết nối từ Python Agent sang Node.js Bridge."""

    def __init__(
        self,
        base_url: str = BRIDGE_BASE_URL,
        ws_url: str = BRIDGE_WS_URL,
        default_timeout: float = 5.0,
        action_timeout: float = 90.0,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.ws_url = ws_url
        self.default_timeout = default_timeout
        self.action_timeout = action_timeout
        self._http: httpx.AsyncClient | None = None

    async def __aenter__(self) -> "BridgeClient":
        self._http = httpx.AsyncClient(
            base_url=self.base_url,
            timeout=self.default_timeout,
            trust_env=False,
        )
        return self

    async def __aexit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        await self.close()

    async def close(self) -> None:
        if self._http is not None:
            await self._http.aclose()
            self._http = None

    def _client(self) -> httpx.AsyncClient:
        if self._http is None:
            raise RuntimeError(
                "BridgeClient chưa được khởi tạo. Hãy dùng: async with BridgeClient() as client:"
            )
        return self._http

    @staticmethod
    def _parse_json(response: httpx.Response) -> dict[str, Any]:
        try:
            payload = response.json()
        except ValueError as err:
            raise BridgeError(
                f"Bridge trả về dữ liệu không phải JSON (HTTP {response.status_code})."
            ) from err
        if not isinstance(payload, dict):
            raise BridgeError(f"JSON phản hồi từ Bridge không đúng định dạng object: {payload!r}")
        return payload

    async def get_health(self) -> HealthResponse:
        """Gọi GET /health để kiểm tra trạng thái Bridge và Bot."""
        response = await self._client().get("/health")
        response.raise_for_status()
        return HealthResponse.model_validate(self._parse_json(response))

    async def get_state(self) -> WorldState:
        """Gọi GET /state để lấy World State Snapshot hiện tại của Bot."""
        response = await self._client().get("/state")
        payload = self._parse_json(response)
        if not payload.get("ok") or "state" not in payload:
            raise BridgeError(
                payload.get("error") or f"Không lấy được /state (HTTP {response.status_code})."
            )
        return WorldState.model_validate(payload["state"])

    async def send_chat(self, message: str) -> dict[str, Any]:
        """Gọi POST /chat để nhờ Bridge gửi tin nhắn vào khung chat Minecraft."""
        response = await self._client().post("/chat", json={"message": message})
        return self._parse_json(response)

    async def execute_action(
        self,
        action: str,
        args: dict[str, Any] | None = None,
        timeout: float | None = None,
    ) -> ActionResult:
        """Gọi POST /action để thực thi 1 kỹ năng trên Bridge."""
        response = await self._client().post(
            "/action",
            json={"action": action, "args": args or {}},
            timeout=timeout if timeout is not None else self.action_timeout,
        )
        payload = self._parse_json(response)
        payload.setdefault("action", action)
        return ActionResult.model_validate(payload)

    async def stop(self) -> dict[str, Any]:
        """Gọi POST /stop để dừng ngay pathfinding và di chuyển trên Bridge."""
        response = await self._client().post("/stop")
        return self._parse_json(response)

    async def listen_events(self, reconnect_delay: float = 2.0) -> AsyncIterator[BridgeEvent]:
        """Lắng nghe luồng sự kiện WS /events và tự kết nối lại khi mất kết nối."""
        while True:
            try:
                async with websockets.connect(self.ws_url, proxy=None) as ws:
                    print(f"[Agent WS] Đã kết nối tới {self.ws_url}")
                    async for raw in ws:
                        if isinstance(raw, bytes):
                            raw = raw.decode("utf-8", errors="replace")
                        try:
                            event = BridgeEvent.model_validate_json(raw)
                        except ValidationError as err:
                            print(f"[Agent WS] Bỏ qua sự kiện sai định dạng: {err}")
                            continue
                        yield event
            except asyncio.CancelledError:
                raise
            except (WebSocketException, OSError) as err:
                print(
                    f"[Agent WS] Mất kết nối ({err}). "
                    f"Thử kết nối lại sau {reconnect_delay:.0f}s..."
                )
                await asyncio.sleep(reconnect_delay)
