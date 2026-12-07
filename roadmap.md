# Lộ trình triển khai theo từng Phase — Minebot (Hybrid Python + Node.js)

Lộ trình được chia thành **6 Phase cho bản v1 (Phase 0 → Phase 5)** theo kiến trúc **Hybrid** (`bridge/` bằng Node.js + Mineflayer, `agent/` bằng Python 3.12). Xong mỗi Phase đều có bài test chạy thật ngay để kiểm chứng.

```mermaid
flowchart LR
    P0["Phase 0: Bridge vào game + Python env"] --> P1["Phase 1: Mắt, Chân & Local API"]
    P1 --> P2["Phase 2: Não AI Python (Groq + Gemini)"]
    P2 --> P3["Phase 3: Vòng lặp tự chủ ReAct"]
    P3 --> P4["Phase 4: Kỹ năng Sinh tồn v1"]
    P4 --> P5["Phase 5: Ổn định, Test & Đóng gói"]
    P5 --> P6["Phase 6+: Chiến đấu / Rương / Web UI"]
```

---

## Phase 0 — Dựng khung dự án & Bot "Hello World" vào game ✅
**Mục tiêu:** Khởi tạo cả 2 thư mục `bridge/` (Node.js) và `agent/` (Python `.venv`), đưa nhân vật bot vào được thế giới **Open to LAN** và cho Python "chào" được Bridge.

- [x] Tạo `.env.example` và `.env` dùng chung ở thư mục gốc `e:\GitRepo\Minebot` (`MC_HOST`, `MC_PORT`, `MC_USERNAME`, `OWNER_USERNAME`, `BRIDGE_PORT=3001`, `GROQ_API_KEY`, `GEMINI_API_KEY`).
- [x] **Trong `bridge/` (Node.js):**
  - Chạy `npm init -y`, bật `"type": "module"`, cài `mineflayer`, `dotenv`, `ws`.
  - Tạo `src/minecraftBot.js` kết nối vào Minecraft + log sự kiện `spawn`, `chat`, `kicked`, `error`.
  - Tạo `src/server.js` mở endpoint tối thiểu `GET /health` và `POST /chat`.
- [x] **Trong `agent/` (Python):**
  - Tạo môi trường ảo `python -m venv .venv` và `requirements.txt` (`httpx`, `python-dotenv`).
  - Tạo script nhỏ gọi `GET /health` và `POST /chat` để gửi câu `"Xin chào từ Python!"` vào Minecraft.

**Tiêu chí hoàn thành (Test trong game):**
1. Mở Minecraft Java → Singleplayer → **Open to LAN** → điền cổng vào `.env`.
2. Chạy `bridge/` → thấy bot spawn vào map.
3. Chạy `agent/` → thấy bot chat `"Xin chào từ Python!"` trong game.

---

## Phase 1 — "Mắt & Chân" trên Bridge + Client bên Python
**Mục tiêu:** Bot biết tự tìm đường đi, đọc được trạng thái thế giới, và Python điều khiển được bot qua HTTP/WebSocket local.

- [ ] **Trong `bridge/` (Node.js):**
  - Cài `mineflayer-pathfinder` và `minecraft-data`.
  - Viết `src/perception.js`: tạo **World State Snapshot** JSON (máu, đói, tọa độ, giờ ngày/đêm, túi đồ, đồ đang cầm, block & người chơi quanh bot).
  - Viết `src/actions/movement.js`: `scan_nearby`, `go_to_player`, `go_to_position` (có timeout), `explore`, và `stopMovement()`.
  - Mở đủ các route trong `src/server.js`: `GET /state`, `POST /action`, `POST /stop`, `WS /events` (đẩy tin nhắn chat từ người chơi sang Python theo thời gian thực).
- [ ] **Trong `agent/` (Python):**
  - Cài thêm `websockets`, `pydantic`.
  - Viết `bridge_client.py` (async): đọc `/state`, gọi `/action`, gọi `/stop`, và lắng nghe `WS /events`.

**Tiêu chí hoàn thành (Test trong game):**
- Chat lệnh test cứng trong Minecraft: `!come` → Python nhận sự kiện qua WebSocket → gọi `POST /action` (`go_to_player`) → bot chạy tới chỗ bạn; `!status` → Python in bảng máu/đói/túi đồ lên Terminal; `!stop` → bot dừng ngay lập tức.

---

## Phase 2 — "Bộ não AI" bằng Python (Groq chính + Gemini dự phòng)
**Mục tiêu:** Xây dựng tầng gọi LLM hỗ trợ **Tool Calling** hoàn toàn bằng Python, ưu tiên **Groq** siêu nhanh và tự động chuyển sang **Gemini** khi gặp lỗi/hết quota.

- [ ] Cài `openai`, `google-genai`, `pytest` vào `agent/.venv`.
- [ ] Viết `agent/core/tools.py`: khai báo 1 bộ Tool Schema chuẩn duy nhất.
- [ ] Viết `agent/llm/groq_provider.py` (dùng `openai` SDK trỏ về endpoint Groq, mặc định `llama-3.3-70b-versatile`, `temperature=0.2`).
- [ ] Viết `agent/llm/gemini_provider.py` (dùng `google-genai` SDK, mặc định `gemini-3.5-flash-lite`).
- [ ] Viết `agent/llm/router.py`:
  - Chuẩn hóa kết quả trả về `{text, tool_calls, provider, model}`.
  - Tự fallback sang Gemini khi Groq gặp `429 Rate Limit`, `5xx`, timeout hoặc lỗi tool JSON, kèm **cooldown 60s**.
- [ ] Viết `agent/llm/prompt.py`: System Prompt hướng dẫn AI lập kế hoạch sinh tồn và trả lời tiếng Việt tự nhiên.

**Tiêu chí hoàn thành (Test độc lập chưa cần mở Minecraft):**
- Chạy `pytest` hoặc script test gửi câu *"lại đây với tôi"* → Groq trả về đúng `tool_call: go_to_player`.
- Thử truyền sai `GROQ_API_KEY` → kiểm tra Router tự log chuyển sang Gemini và vẫn trả đúng `tool_call`.

---

## Phase 3 — "Tự chủ nhiều bước": Autonomous Agent Loop (Python ReAct)
**Mục tiêu:** Nối **Bộ não Python (Phase 2)** với **Bridge (Phase 1)** thành vòng lặp tự suy luận và thực thi nhiều bước liên tiếp.

- [ ] Viết `agent/core/memory.py`: lưu lịch sử hội thoại cửa sổ trượt (giữ N lượt gần nhất để tiết kiệm token).
- [ ] Viết `agent/core/agent_loop.py`:
  - Vòng lặp `GET /state` → gọi `LLM Router` → gọi `POST /action` → đọc kết quả → lặp lại tối đa `MAX_AGENT_STEPS = 15`.
  - Hỗ trợ `asyncio.Event` / cancel task để khi người chơi gõ `stop` / `dừng` thì hủy cả vòng lặp Python lẫn gửi `POST /stop` sang Bridge.
- [ ] Hoàn thiện `agent/main.py`: nhận lệnh đồng thời từ **Chat trong Minecraft** (qua WebSocket, lọc theo `OWNER_USERNAME`) và **Terminal CLI**.

**Tiêu chí hoàn thành (Test trong game):**
- Chat tự nhiên: *"quanh đây có gỗ không, xem giúp tôi rồi chạy lại báo cáo nhé"*.
- Quan sát Terminal thấy Python tự gọi `scan_nearby` → đọc kết quả → gọi `go_to_player` → gửi tin nhắn báo cáo tiếng Việt trong game.
- Gõ `dừng` giữa chừng là bot hủy nhiệm vụ ngay lập tức.

---

## Phase 4 — "Tay nghề Sinh tồn v1": Khai thác, Chế tạo, Nung lò & Ăn uống
**Mục tiêu:** Bổ sung trọn bộ kỹ năng sinh tồn vào `bridge/src/actions/` và đăng ký Tool tương ứng bên `agent/core/tools.py`. *(Chia làm **4A** và **4B** để test gọn từng mảng.)*

### Phase 4A — Thu thập & Sinh tồn cơ bản
- [ ] `bridge/src/actions/gathering.js`: viết `collect_block(blockName, count)` — hỗ trợ alias (`wood`/`log`, `stone`...), tự cầm công cụ phù hợp nhất theo `minecraft-data`, có timeout & bỏ qua block kẹt để không treo trên `1.21.4`, tự nhặt đồ rơi.
- [ ] `bridge/src/actions/survival.js`: viết `eat_food`, `equip_item`, `give_item`.
- [ ] `bridge/src/reflexes.js`: phản xạ nền không tốn AI — tự ăn khi `bot.food < 16` (có lock tránh ngắt tay đang đào/chế tạo).
- [ ] Đăng ký 4 tool mới vào `agent/core/tools.py`.

**Test 4A:** Chat *"đi chặt 8 cục gỗ rồi mang lại thả cho tôi"* → bot tự chặt cây, nhặt đủ 8 gỗ, chạy tới và ném cho bạn.

### Phase 4B — Đặt block, Chế tạo & Nung lò
- [ ] `bridge/src/actions/crafting.js`:
  - `place_block(blockName)`: chọn ô trống an toàn gần bot và đặt block.
  - `craft_item(itemName, count)`: tự tra công thức trong `minecraft-data`, tự tìm hoặc đặt `crafting_table` khi cần; nếu thiếu đồ thì trả về danh sách thiếu rõ ràng để AI tự đi kiếm.
  - `smelt_item(itemName, fuelName, count)`: tìm hoặc đặt `furnace`, nạp nhiên liệu + nguyên liệu, chờ lấy thành phẩm.
- [ ] Đăng ký 3 tool mới vào `agent/core/tools.py` và tinh chỉnh hướng dẫn thứ tự sinh tồn trong `agent/llm/prompt.py`.

**Test 4B (Bài test tốt nghiệp v1):**
1. Thả bot tay trắng vào map rồi chat: *"chế tạo cho tôi 1 cái cúp đá"* → bot tự chặt gỗ → làm ván/gậy/bàn chế tạo/cúp gỗ → đào đá cuội → làm cúp đá → báo xong.
2. Chat: *"đào 3 cục sắt thô rồi nung thành thỏi sắt"* → bot dùng cúp đá đào quặng sắt, dùng lò nung + than/gỗ để nung ra thỏi sắt.

---

## Phase 5 — Ổn định, Chống lỗi & Đóng gói v1
**Mục tiêu:** Đảm bảo chạy mượt lâu dài, dễ khởi chạy bằng 1 lệnh và có bộ test tự động.

- [ ] Xử lý sự cố trong game: bot chết/respawn (tự hủy task đang chạy dở và báo người chơi), tự kết nối lại khi Bridge khởi động lại, công cụ gãy giữa chừng.
- [ ] Tinh chỉnh `agent/llm/prompt.py` dựa trên log thực tế ở Phase 4 để AI ít lặp bước thừa.
- [ ] Hoàn thiện bộ `pytest` trong `agent/tests/` (test LLM fallback, schema converter, agent loop với mock bridge).
- [ ] Tạo `start.ps1` (khởi chạy gọn cả `bridge` và `agent`) + viết `README.md` hướng dẫn đầy đủ.

**Tiêu chí hoàn thành:**
- `pytest` pass 100%.
- Chạy liên tục 15–20 phút với chuỗi lệnh sinh tồn liên hoàn mà không crash hay kẹt bot.

---

## Phase 6+ — Mở rộng sau v1 (Tùy chọn)
- **Phase 6 — Đồng hành & Chiến đấu:** `follow_player` liên tục, `attack_mob`, tự vệ khi bị quái đánh, ngủ qua đêm.
- **Phase 7 — Quản lý kho & Xây dựng:** `store_in_chest` / `take_from_chest`, làm nông, xây nhà cơ bản.
- **Phase 8 — Nâng cấp AI & Web Dashboard:** Áp dụng LangGraph / bộ nhớ dài hạn trong Python + giao diện web xem suy nghĩ AI và điều khiển trực quan.
