# Kế hoạch & Kiến trúc tổng thể: Minebot (Hybrid Python AI + Node.js Mineflayer)

Tài liệu này chốt hướng đi theo kiến trúc **Hybrid chuẩn kiểu Voyager** (Python làm bộ não AI + Node.js/Mineflayer làm tay chân trong Minecraft) cho bản v1 trước khi bắt đầu code.

---

## 1. Cấu hình mục tiêu đã chốt

| Hạng mục | Quyết định |
|---|---|
| **Phiên bản Minecraft** | Java Edition `1.20.4` / `1.21.1` / `1.21.4` (Open to LAN hoặc Server local/offline) |
| **Kiến trúc Bot** | **Hybrid:** **Python 3.12** (AI Agent / Bộ não) ↔ HTTP & WebSocket local ↔ **Node.js + Mineflayer** (Bridge / Tay chân & Mắt) |
| **Bộ não AI (LLM)** | **Groq** làm não chính (phản hồi siêu nhanh) → **Gemini** tự động dự phòng (fallback) |
| **Phạm vi v1** | **Sinh tồn & Thu thập** (chặt gỗ, đào đá/quặng, chế tạo đồ, nung lò, ăn uống, tìm tài nguyên, di chuyển & đưa đồ cho người chơi) |
| **Ngôn ngữ giao tiếp** | Ra lệnh tự nhiên bằng **Tiếng Việt** (và Tiếng Anh) qua chat trong Minecraft hoặc Terminal CLI |

---

## 2. Kiến trúc luồng hoạt động (Hybrid)

```mermaid
flowchart TD
    MC["Minecraft Java (1.20.4 - 1.21.4)"] <--> Bridge["bridge/ — Node.js + Mineflayer (Tay chân & Mắt)"]
    Bridge -. "Phản xạ nền không tốn AI" .-> Reflex["Tự ăn khi đói (reflexes.js)"]
    Bridge -- "WS /events (Chat, Death) + GET /state" --> Agent["agent/ — Python 3.12 AI Agent (Bộ não)"]
    CLI["Terminal CLI"] --> Agent
    Agent --> Loop["ReAct Agent Loop (Tự chủ nhiều bước + Abort/Stop)"]
    Loop --> Router["LLM Router (Python)"]
    Router --> Groq["Groq API - Não chính (llama-3.3-70b-versatile)"]
    Groq -. "429 / Timeout / Tool JSON lỗi" .-> Gemini["Gemini API - Dự phòng (gemini-3.5-flash-lite)"]
    Groq --> Decision["Chọn Tool Call hoặc Trả lời"]
    Gemini --> Decision
    Decision -- "POST /action hoặc POST /chat" --> Bridge
```

### Giao tiếp giữa `agent/` (Python) và `bridge/` (Node.js)
Hai tiến trình nói chuyện với nhau cục bộ trên `127.0.0.1:3001` qua giao thức JSON gọn nhẹ:
- `GET /health` — kiểm tra trạng thái kết nối tới server Minecraft.
- `GET /state` — lấy **World State Snapshot** (máu, đói, tọa độ, giờ ngày/đêm, túi đồ, đồ đang cầm, block/người chơi quanh bot).
- `POST /action` — gọi 1 kỹ năng cụ thể (ví dụ `{"action": "collect_block", "args": {"blockName": "wood", "count": 8}}`) và nhận lại kết quả + lý do thất bại (nếu có).
- `POST /stop` — hủy ngay pathfinding và hành động đang chạy.
- `POST /chat` — gửi tin nhắn chat vào trong game Minecraft.
- `WS /events` — đẩy sự kiện theo thời gian thực (người chơi chat lệnh mới, bot chết/respawn, mất kết nối) sang Python Agent.

---

## 3. Chiến lược phối hợp Groq + Gemini (trong Python)

- **1 bộ Tool Schema duy nhất:** Khai báo tập trung trong `agent/core/tools.py`, sau đó các adapter tự chuyển đổi sang định dạng của **Groq** (`openai` SDK) và **Gemini** (`google-genai` SDK).
- **Chính sách Fallback thông minh:**
  - Mặc định gọi **Groq** với `temperature = 0.2` để gọi tool chuẩn xác.
  - Tự chuyển sang **Gemini** khi Groq gặp `429 Rate Limit`, `5xx`, timeout, hoặc trả tool call sai schema (`tool_use_failed`).
  - Gắn **cooldown ngắn** (60 giây) khi Groq dính `429` để các bước tiếp theo trong cùng nhiệm vụ đi thẳng qua Gemini.
- **Dễ đổi model:** Cấu hình model Groq và Gemini trong `.env`, không cần sửa code.

---

## 4. Bộ kỹ năng (Tools) cho v1

### Nhóm A — Quan sát & Di chuyển nền
- `scan_nearby(target, radius)`: Quét block tài nguyên, bàn chế tạo, lò nung, người chơi xung quanh.
- `go_to_player(playerName)`: Tự tìm đường chạy lại chỗ người chơi bằng `mineflayer-pathfinder`.
- `go_to_position(x, y, z)`: Đi tới tọa độ chỉ định (có timeout chống kẹt).
- `explore(distance)`: Tự di chuyển khám phá hướng mới khi quanh đây không thấy tài nguyên cần tìm.

### Nhóm B — Thu thập & Khai thác
- `collect_block(blockName, count)`:
  - Hỗ trợ tên nhóm thân thiện (`wood` / `log` → mọi loại gỗ; `stone` → đá/đá cuội...).
  - Tự chọn và cầm công cụ phù hợp nhất theo `minecraft-data`.
  - Viết cơ chế thu thập custom có **timeout & bỏ qua block kẹt** để tránh lỗi treo vô hạn vốn hay gặp trên `1.21.4`.

### Nhóm C — Chế tạo, Nung lò & Sinh tồn
- `place_block(blockName)`: Tìm ô đất trống an toàn gần bot và đặt block (bàn chế tạo, lò nung, đuốc...).
- `craft_item(itemName, count)`: Tra công thức từ `minecraft-data`; tự tìm hoặc đặt `crafting_table` khi cần; báo rõ nguyên liệu còn thiếu để AI tự đi thu thập tiếp.
- `smelt_item(itemName, fuelName, count)`: Tìm hoặc đặt `furnace`, nạp nhiên liệu & nguyên liệu, theo dõi và lấy thành phẩm.
- `eat_food(foodName?)`: Ăn thức ăn trong túi đồ.
- `equip_item(itemName, destination?)`: Cầm công cụ/vũ khí hoặc mặc giáp.
- `give_item(itemName, count, playerName)`: Chạy lại gần người chơi và thả vật phẩm cho bạn.

---

## 5. Cấu trúc thư mục dự kiến (`e:\GitRepo\Minebot`)

```text
Minebot/
├── .env.example                 # Cấu hình dùng chung (API keys, MC host/port, bridge URL)
├── start.ps1                    # Script chạy nhanh cả bridge + agent (Phase 5)
├── README.md                    # Hướng dẫn cài đặt, Open to LAN và lệnh mẫu
├── bridge/                      # Node.js 26 + Mineflayer (Tay chân & Mắt)
│   ├── package.json
│   └── src/
│       ├── server.js            # HTTP/WebSocket local API (127.0.0.1:3001)
│       ├── config.js            # Đọc cấu hình kết nối Minecraft
│       ├── minecraftBot.js      # Mineflayer + pathfinder + Movements
│       ├── perception.js        # Tạo World State Snapshot JSON
│       ├── reflexes.js          # Phản xạ nền (tự ăn khi đói)
│       └── actions/
│           ├── movement.js      # scan_nearby, go_to_player, go_to_position, explore, stop
│           ├── gathering.js     # collect_block (chống treo 1.21.4, tự chọn tool)
│           ├── crafting.js      # place_block, craft_item, smelt_item
│           └── survival.js      # eat_food, equip_item, give_item
└── agent/                       # Python 3.12 (Bộ não AI)
    ├── requirements.txt         # openai, google-genai, httpx, websockets, pydantic, python-dotenv
    ├── main.py                  # Điểm khởi chạy: nghe WS events + Terminal CLI
    ├── config.py                # Đọc & validate .env
    ├── bridge_client.py         # Client gọi sang Node.js bridge
    ├── llm/
    │   ├── router.py            # Groq (chính) → Gemini (dự phòng) + cooldown
    │   ├── groq_provider.py     # Adapter gọi Groq API
    │   ├── gemini_provider.py   # Adapter gọi Gemini API
    │   └── prompt.py            # System prompt sinh tồn tiếng Việt/Anh
    ├── core/
    │   ├── tools.py             # Khai báo 1 bộ Tool Schema chuẩn duy nhất
    │   ├── memory.py            # Bộ nhớ hội thoại cửa sổ trượt
    │   └── agent_loop.py        # Vòng lặp ReAct tự chủ + hủy khẩn cấp (stop)
    └── tests/                   # pytest cho LLM router fallback, tool schema, agent loop
```

---

## 6. Lộ trình mở rộng sau v1 (Phase 6+)

1. **Phase 6 — Đồng hành & Chiến đấu:** Đi theo người chơi liên tục (`follow`), tự đánh quái (`attack_mob`), tự vệ khi bị tấn công, ngủ qua đêm.
2. **Phase 7 — Kho đồ & Xây dựng:** Cất/lấy đồ rương (`chest`), làm nông (trồng & thu hoạch lúa), xây công trình mẫu.
3. **Phase 8 — AI nâng cao & Web Dashboard:** Nâng cấp bộ nhớ dài hạn / LangGraph trong Python + giao diện web xem suy nghĩ AI theo thời gian thực.
