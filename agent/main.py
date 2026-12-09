import asyncio
from collections.abc import Awaitable, Callable
import sys

import httpx



from bridge_client import (
    ActionResult,
    BridgeClient,
    BridgeError,
    BridgeEvent,
    WorldState,
)
from config import BRIDGE_BASE_URL, BRIDGE_WS_URL, OWNER_USERNAME


from core.agent_loop import AgentLoop
from llm.router import LLMRouter

STOP_WORDS = {"stop", "dừng", "dung", "!stop", "hủy", "huy"}
def configure_console_encoding() -> None:
    """Đảm bảo in tiếng Việt không bị lỗi font/encoding trên PowerShell Windows."""
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            try:
                stream.reconfigure(encoding="utf-8", errors="replace")
            except OSError:
                pass


def format_state(state: WorldState) -> str:
    """Định dạng WorldState thành bảng trạng thái dễ đọc trên Terminal."""
    day_label = "Ngày" if state.time.isDay else "Đêm"
    held_text = (
        f"{state.heldItem.name} x{state.heldItem.count}"
        if state.heldItem
        else "Tay không"
    )
    equip_parts = [
        f"{label}: {val}"
        for label, val in (
            ("mũ", state.equipment.head),
            ("áo", state.equipment.torso),
            ("quần", state.equipment.legs),
            ("giày", state.equipment.feet),
            ("tay phụ", state.equipment.offHand),
        )
        if val
    ]
    equip_text = ", ".join(equip_parts) if equip_parts else "Không mặc"
    inventory_text = (
        ", ".join(f"{item.name} x{item.count}" for item in state.inventory)
        if state.inventory
        else "Trống"
    )
    players_text = (
        ", ".join(f"{p.username} ({p.distance}m)" for p in state.nearbyPlayers)
        if state.nearbyPlayers
        else "Không có"
    )
    blocks_text = (
        ", ".join(f"{name}: {count}" for name, count in state.nearbyBlocks.items())
        if state.nearbyBlocks
        else "Không có"
    )
    entities_text = (
        ", ".join(f"{e.name} ({e.distance}m)" for e in state.nearbyEntities[:10])
        if state.nearbyEntities
        else "Không có"
    )
    items_text = (
        ", ".join(f"{it.name} x{it.count} ({it.distance}m)" for it in state.nearbyItems[:10])
        if state.nearbyItems
        else "Không có"
    )

    lines = [
        "================ TRẠNG THÁI BOT ================",
        f"Bot      : {state.username} (MC {state.mcVersion or 'unknown'})",
        f"Sinh tồn : Máu {state.health}/20 | Đói {state.food}/20",
        f"Tọa độ   : ({state.position.x:.1f}, {state.position.y:.1f}, {state.position.z:.1f})",
        f"Thời gian: {day_label} (tick {state.time.timeOfDay})",
        f"Đang cầm : {held_text}",
        f"Đang mặc : {equip_text}",
        f"Túi đồ   : {inventory_text}",
        f"Người gần: {players_text}",
        f"Mob gần  : {entities_text}",
        f"Đồ rơi   : {items_text}",
        f"Block gần: {blocks_text}",
        "================================================",
    ]
    return "\n".join(lines)


def log_action_result(label: str, result: ActionResult) -> None:
    status = "OK" if result.ok else ("STOPPED" if result.stopped else "FAIL")
    detail = result.message or result.error or ""
    print(f"[Agent Action:{label}] {status}" + (f" - {detail}" if detail else ""))


class TaskController:
    """Quản lý tác vụ chạy nền để các lệnh di chuyển không chặn WebSocket (hỗ trợ !stop tức thì)."""

    def __init__(self, client: BridgeClient, agent_loop: AgentLoop | None = None) -> None:
        self._client = client
        self._task: asyncio.Task[None] | None = None
        self._agent_loop = agent_loop

    @property
    def is_running(self) -> bool:
        return self._task is not None and not self._task.done()

    async def cancel(self, stop_bridge: bool = True) -> bool:
        had_task = self.is_running
        if self._agent_loop is not None:
            await self._agent_loop.request_stop(stop_bridge=stop_bridge)

        if self._task is not None and not self._task.done():
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
        self._task = None

        stopped_ok = False
        if stop_bridge and self._agent_loop is None:
            try:
                res = await self._client.stop()
                stopped_ok = bool(res.get("ok"))
                if not stopped_ok and res.get("error"):
                    print(f"[Agent] POST /stop: {res.get('error')}")
            except (httpx.HTTPError, BridgeError) as err:
                print(f"[Agent] Lỗi khi gửi POST /stop: {err}")
        return had_task or stopped_ok

    async def start(
        self,
        label: str,
        coro_factory: Callable[[], Awaitable[None]],
    ) -> None:
        if self.is_running:
            print("[Agent] Đang có tác vụ trước đó, hủy để nhận lệnh mới...")
            await self.cancel(stop_bridge=True)

        async def _runner() -> None:
            try:
                await coro_factory()
            except asyncio.CancelledError:
                print(f"[Agent] Đã hủy tác vụ nền: {label}")
                raise
            except (BridgeError, httpx.HTTPError) as err:
                print(f"[Agent] Lỗi thực thi {label}: {err}")
            except Exception as err:
                print(f"[Agent] Lỗi không mong đợi trong {label}: {err}")
            finally:
                if self._task is asyncio.current_task():
                    self._task = None

        self._task = asyncio.create_task(_runner(), name=f"action:{label}")


def is_authorized(sender: str) -> bool:
    if not OWNER_USERNAME:
        return True
    return sender.strip().lower() == OWNER_USERNAME.lower()


async def safe_chat(client: BridgeClient, message: str) -> None:
    try:
        res = await client.send_chat(message)
        if not res.get("ok"):
            print(f"[Agent] Gửi chat thất bại: {res.get('error')}")
    except (httpx.HTTPError, BridgeError) as err:
        print(f"[Agent] Không gửi được chat: {err}")


async def handle_chat(
    client: BridgeClient,
    tasks: TaskController,
    agent_loop: AgentLoop,
    sender: str,
    message: str,
) -> None:
    print(f"[MC Chat] <{sender}> {message}")

    if not is_authorized(sender):
        return

    text = message.strip()
    if not text or text.lower() == "ping":
        return

    if text.lower() in STOP_WORDS:
        await tasks.cancel(stop_bridge=True)
        print("[Agent] Đã dừng ngay theo yêu cầu.")
        await safe_chat(client, "Đã dừng ngay!")
        return

    if not text.startswith("!"):
        async def _run_ai() -> None:
            await agent_loop.run(text, sender=sender, announce=True)

        await tasks.start("react", _run_ai)
        return

    parts = text.split()
    cmd = parts[0].lower()
    args = parts[1:]

    if cmd == "!help":
        await safe_chat(
            client,
            "Chat tự nhiên để ra lệnh AI, hoặc dùng: !status | !come | !stop | !scan | !explore | !goto | !reset",
        )
        return

    if cmd == "!reset":
        agent_loop.memory.clear()
        print("[Agent] Đã xóa bộ nhớ hội thoại.")
        await safe_chat(client, "Đã xóa trí nhớ hội thoại rồi nhé!")
        return

    if cmd == "!status":
        try:
            state = await client.get_state()
        except (BridgeError, httpx.HTTPError) as err:
            print(f"[Agent] Lỗi !status: {err}")
            await safe_chat(client, f"Không đọc được trạng thái: {err}")
            return

        print(format_state(state))
        summary = (
            f"Máu {state.health}/20 | Đói {state.food}/20 | "
            f"Vị trí ({state.position.x:.0f}, {state.position.y:.0f}, {state.position.z:.0f}) | "
            f"Túi: {len(state.inventory)} loại"
        )
        await safe_chat(client, summary)
        return

    if cmd == "!come":
        async def _run_come() -> None:
            result = await client.execute_action("go_to_player", {"playerName": sender})
            log_action_result("go_to_player", result)
            if not result.ok and not result.message and result.error:
                await safe_chat(client, f"Lỗi !come: {result.error}")

        await tasks.start("go_to_player", _run_come)
        return

    if cmd == "!stop":
        await tasks.cancel(stop_bridge=True)
        print("[Agent] Đã dừng theo lệnh !stop.")
        await safe_chat(client, "Đã dừng ngay!")
        return

    if cmd == "!scan":
        target = args[0] if len(args) >= 1 else ""
        radius = 24
        if len(args) >= 2:
            try:
                radius = int(args[1])
            except ValueError:
                await safe_chat(client, "Cú pháp: !scan [từ_khóa] [bán_kính]")
                return

        try:
            result = await client.execute_action(
                "scan_nearby",
                {"target": target, "radius": radius},
                timeout=15.0,
            )
        except (BridgeError, httpx.HTTPError) as err:
            print(f"[Agent] Lỗi !scan: {err}")
            await safe_chat(client, f"Lỗi !scan: {err}")
            return

        log_action_result("scan_nearby", result)
        if not result.ok:
            await safe_chat(client, f"Quét thất bại: {result.error}")
            return

        extra = result.model_extra or {}
        blocks = extra.get("blocks") or []
        players = extra.get("players") or []
        entities = extra.get("entities") or []
        items = extra.get("items") or []
        actual_radius = extra.get("radius", radius)

        print(
            f"[Agent Scan] Bán kính {actual_radius}m | "
            f"{len(blocks)} block | {len(players)} người chơi | "
            f"{len(entities)} mob | {len(items)} đồ rơi"
        )
        for blk in blocks[:10]:
            print(
                f"  - [Block] {blk.get('name')} tại ({blk.get('x')}, {blk.get('y')}, {blk.get('z')}) "
                f"[{blk.get('distance')}m]"
            )
        for ent in entities[:10]:
            print(
                f"  - [Mob] {ent.get('name')} ({ent.get('type')}) tại "
                f"({ent.get('x')}, {ent.get('y')}, {ent.get('z')}) [{ent.get('distance')}m]"
            )
        for it in items[:10]:
            print(
                f"  - [Item] {it.get('name')} x{it.get('count', 1)} tại "
                f"({it.get('x')}, {it.get('y')}, {it.get('z')}) [{it.get('distance')}m]"
            )
        await safe_chat(
            client,
            f"Quét {actual_radius}m ({target or 'mặc định'}): "
            f"{len(blocks)} block, {len(entities)} mob, {len(items)} đồ rơi, {len(players)} người chơi.",
        )
        return

    if cmd == "!explore":
        distance = 16
        if args:
            try:
                distance = max(4, min(int(args[0]), 64))
            except ValueError:
                await safe_chat(client, "Cú pháp: !explore [khoảng_cách]")
                return

        async def _run_explore() -> None:
            await safe_chat(client, f"Đang đi khám phá khoảng {distance} block...")
            result = await client.execute_action("explore", {"distance": distance})
            log_action_result("explore", result)
            if result.ok:
                target_pos = (result.model_extra or {}).get("target") or {}
                await safe_chat(
                    client,
                    f"Đã khám phá tới ({target_pos.get('x')}, {target_pos.get('z')})!",
                )
            elif not result.stopped:
                await safe_chat(client, f"Khám phá thất bại: {result.error}")

        await tasks.start("explore", _run_explore)
        return

    if cmd == "!goto":
        if len(args) < 3:
            await safe_chat(client, "Cú pháp: !goto <x> <y> <z>")
            return
        try:
            x, y, z = float(args[0]), float(args[1]), float(args[2])
        except ValueError:
            await safe_chat(client, "Tọa độ x, y, z phải là số hợp lệ.")
            return

        async def _run_goto() -> None:
            await safe_chat(client, f"Đang đi tới ({x:.0f}, {y:.0f}, {z:.0f})...")
            result = await client.execute_action(
                "go_to_position",
                {"x": x, "y": y, "z": z, "range": 1},
            )
            log_action_result("go_to_position", result)
            if result.ok:
                await safe_chat(client, f"Đã tới ({x:.0f}, {y:.0f}, {z:.0f})!")
            elif not result.stopped:
                await safe_chat(client, f"Không đi tới được: {result.error}")

        await tasks.start("go_to_position", _run_goto)
        return

    await safe_chat(client, f"Không rõ lệnh '{cmd}'. Gõ !help để xem danh sách lệnh.")


async def handle_event(
    client: BridgeClient,
    tasks: TaskController,
    agent_loop: AgentLoop,
    event: BridgeEvent,
) -> None:
    if event.type == "chat":
        sender = str(event.data.get("sender", ""))
        message = str(event.data.get("message", ""))
        if sender and message:
            await handle_chat(client, tasks, agent_loop, sender, message)
        return

    if event.type == "connected":
        spawned = event.data.get("spawned")
        print(f"[Agent Event] Bridge WS sẵn sàng (bot spawned={spawned})")
        return

    if event.type == "spawn":
        pos = event.data.get("position")
        print(f"[Agent Event] Bot đã spawn tại {pos}")
        return

    if event.type == "death":
        print("[Agent Event] Bot đã chết! Hủy tác vụ đang chạy (nếu có).")
        await tasks.cancel(stop_bridge=False)
        return

    if event.type in {"kicked", "disconnected"}:
        reason = event.data.get("reason", "")
        print(f"[Agent Event] Bot {event.type}: {reason}")
        await tasks.cancel(stop_bridge=False)
        return

    print(f"[Agent Event] {event.type}: {event.data}")


async def send_oneshot_chat(client: BridgeClient, message: str) -> None:
    """Chế độ Phase 0: gửi 1 tin nhắn từ tham số dòng lệnh rồi thoát."""
    health = await client.get_health()
    bot = health.bot
    print(
        f"[Agent] Bridge: {health.bridge} | Bot: {bot.username} | "
        f"Đã vào game (spawned): {bot.spawned} | Minecraft: {bot.host}:{bot.port}"
    )
    if not bot.spawned:
        print(
            "[Agent] Bridge đang chạy nhưng Bot chưa vào thế giới Minecraft.\n"
            f"-> Chi tiết: {bot.lastError or 'Đang chờ spawn...'}"
        )
        return

    result = await client.send_chat(message)
    if result.get("ok"):
        print(f'[Agent] Đã gửi chat vào Minecraft thành công: "{result.get("sent")}"')
    else:
        print(f"[Agent] Gửi chat thất bại: {result.get('error')}")

async def cli_input_loop(
    client: BridgeClient,
    tasks: TaskController,
    agent_loop: AgentLoop,
) -> None:
    """Đọc lệnh gõ từ Terminal CLI song song với WebSocket từ Minecraft."""
    cli_sender = OWNER_USERNAME or "CLI"

    def _read_line() -> str | None:
        try:
            return input()
        except EOFError:
            return None

    while True:
        line = await asyncio.to_thread(_read_line)
        if line is None:
            return
        cleaned = line.strip()
        if not cleaned:
            continue
        if cleaned.lower() in {"exit", "quit"}:
            print("[Agent] Đang thoát theo lệnh Terminal...")
            return
        await handle_chat(client, tasks, agent_loop, cli_sender, cleaned)


async def run_agent_listener(client: BridgeClient) -> None:
    """Lắng nghe đồng thời WS /events từ Minecraft và Terminal CLI qua vòng lặp ReAct."""
    health = await client.get_health()
    bot = health.bot
    print(
        f"[Agent] Bridge: {health.bridge} | Bot: {bot.username} | "
        f"Đã vào game (spawned): {bot.spawned} | Minecraft: {bot.host}:{bot.port}"
    )
    if not bot.spawned:
        print(
            "[Agent] Bot chưa spawn vào thế giới Minecraft "
            f"({bot.lastError or 'đang chờ spawn...'}). Vẫn tiếp tục nghe sự kiện WS..."
        )

    owner_info = OWNER_USERNAME or "(tất cả người chơi — chưa đặt OWNER_USERNAME)"
    router = LLMRouter()
    agent_loop = AgentLoop(client, router)
    tasks = TaskController(client, agent_loop=agent_loop)
    models_info = " -> ".join(f"{p.name} ({p.model})" for p in router.providers)

    print(f"[Agent] Chủ sở hữu được phép ra lệnh: {owner_info}")
    print(f"[Agent] Não AI sẵn sàng: {models_info}")
    print(
        "[Agent] Chat tiếng Việt tự nhiên trong game hoặc gõ trực tiếp ở Terminal! "
        "(gõ 'dừng' để hủy, '!help' để xem lệnh nhanh, 'exit' hoặc Ctrl+C để thoát)"
    )

    async def _ws_loop() -> None:
        async for event in client.listen_events():
            await handle_event(client, tasks, agent_loop, event)

    running_tasks: list[asyncio.Task[None]] = [
        asyncio.create_task(_ws_loop(), name="ws_events")
    ]
    if sys.stdin.isatty():
        running_tasks.append(
            asyncio.create_task(
                cli_input_loop(client, tasks, agent_loop),
                name="cli_input",
            )
        )

    try:
        done, pending = await asyncio.wait(
            running_tasks,
            return_when=asyncio.FIRST_COMPLETED,
        )
        for task in pending:
            task.cancel()
        for task in done:
            exc = task.exception()
            if exc is not None and not isinstance(exc, asyncio.CancelledError):
                raise exc
    finally:
        for task in running_tasks:
            if not task.done():
                task.cancel()
        await tasks.cancel(stop_bridge=False)


async def async_main() -> None:
    print(f"[Agent] Đang kết nối tới cầu nối tại {BRIDGE_BASE_URL} ...")
    async with BridgeClient(BRIDGE_BASE_URL, BRIDGE_WS_URL) as client:
        try:
            if len(sys.argv) > 1:
                message = " ".join(sys.argv[1:]).strip()
                await send_oneshot_chat(client, message)
            else:
                await run_agent_listener(client)
        except httpx.ConnectError:
            print(
                "[Agent] Không kết nối được tới Node.js Bridge!\n"
                "-> Hãy mở terminal khác và chạy: cd bridge ; npm start"
            )
            sys.exit(1)


def main() -> None:
    configure_console_encoding()
    try:
        asyncio.run(async_main())
    except KeyboardInterrupt:
        print("\n[Agent] Đã dừng Python Agent.")


if __name__ == "__main__":
    main()
