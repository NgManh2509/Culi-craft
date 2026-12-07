import sys
import httpx
from config import BRIDGE_BASE_URL


def check_health() -> dict:
    """Gọi GET /health để kiểm tra Node.js Bridge và trạng thái Bot trong Minecraft."""
    response = httpx.get(f"{BRIDGE_BASE_URL}/health", timeout=5.0)
    response.raise_for_status()
    return response.json()


def send_chat(message: str) -> dict:
    """Gọi POST /chat để nhờ Bridge gửi tin nhắn vào khung chat Minecraft."""
    response = httpx.post(
        f"{BRIDGE_BASE_URL}/chat",
        json={"message": message},
        timeout=5.0,
    )
    return response.json()


def main() -> None:
    print(f"[Agent] Đang kiểm tra cầu nối tại {BRIDGE_BASE_URL} ...")

    try:
        health = check_health()
    except httpx.ConnectError:
        print(
            "[Agent] Không kết nối được tới Node.js Bridge!\n"
            "-> Hãy mở terminal khác và chạy: cd bridge ; npm start"
        )
        sys.exit(1)

    bot = health.get("bot", {})
    print(
        f"[Agent] Bridge: {health.get('bridge')} | "
        f"Bot: {bot.get('username')} | "
        f"Đã vào game (spawned): {bot.get('spawned')} | "
        f"Minecraft: {bot.get('host')}:{bot.get('port')}"
    )

    if not bot.get("spawned"):
        print(
            "[Agent] Bridge đang chạy nhưng Bot chưa vào được thế giới Minecraft.\n"
            f"-> Chi tiết: {bot.get('lastError') or 'Đang chờ spawn...'}\n"
            "-> Gợi ý: Mở Minecraft -> Open to LAN -> cập nhật MC_PORT trong .env -> khởi động lại Bridge."
        )
        return

    # Lấy nội dung chat từ tham số dòng lệnh nếu có, mặc định gửi lời chào Phase 0
    message = " ".join(sys.argv[1:]).strip() or "Xin chào từ Python Agent!"
    result = send_chat(message)

    if result.get("ok"):
        print(f"[Agent] Đã gửi chat vào Minecraft thành công: \"{result.get('sent')}\"")
    else:
        print(f"[Agent] Gửi chat thất bại: {result.get('error')}")


if __name__ == "__main__":
    main()
