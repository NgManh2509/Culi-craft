from dataclasses import dataclass
from typing import Any

@dataclass(frozen=True)
class ToolSpec:
    name:str
    description: str
    parameters: dict[str, Any]

TOOLS: tuple[ToolSpec, ...] = (
    ToolSpec(
        name="scan_nearby",
        description=(
            "Quét các block tài nguyên (gỗ, đá, quặng, bàn chế tạo, lò nung, rương...), "
            "người chơi, sinh vật/quái vật (zombie, skeleton, creeper, động vật...) "
            "và vật phẩm rơi dưới đất (rìu, cúp, gỗ rơi...) xung quanh bot."
        ),
        parameters={
            "type": "object",
            "properties": {
                "target": {
                    "type": "string",
                    "description": (
                        "Từ khóa block, mob hoặc vật phẩm rơi cần tìm (vd: 'wood', 'flowers', 'iron_ore', "
                        "'zombie', 'hostile', 'cow', 'axe', 'item'). Để trống để quét mặc định."
                    ),
                },
                "radius": {
                    "type": "integer",
                    "description": "Bán kính quét tính theo block (từ 4 đến 48, mặc định 24).",
                },
            },
            "required": [],
        },
    ),
    ToolSpec(
        name="go_to_player",
        description="Di chuyển bot tới đứng gần một người chơi cụ thể (có thể tự /tp nếu quá xa).",
        parameters={
            "type": "object",
            "properties": {
                "playerName": {
                    "type": "string",
                    "description": "Tên chính xác của người chơi trong Minecraft.",
                },
                "range": {
                    "type": "integer",
                    "description": "Khoảng cách dừng lại gần người chơi (mặc định 2 block).",
                },
                "allowTp": {
                    "type": "boolean",
                    "description": "Cho phép dùng lệnh /tp nếu người chơi ở quá xa (mặc định true).",
                },
            },
            "required": ["playerName"],
        },
    ),
    ToolSpec(
        name="go_to_position",
        description="Di chuyển bot tới một tọa độ (x, y, z) cụ thể trong thế giới.",
        parameters={
            "type": "object",
            "properties": {
                "x": {"type": "number", "description": "Tọa độ X đích."},
                "y": {"type": "number", "description": "Tọa độ Y đích."},
                "z": {"type": "number", "description": "Tọa độ Z đích."},
                "range": {
                    "type": "integer",
                    "description": "Sai số khoảng cách chấp nhận được (mặc định 1 block).",
                },
            },
            "required": ["x", "y", "z"],
        },
    ),
    ToolSpec(
        name="explore",
        description="Cho bot tự đi khám phá một hướng ngẫu nhiên khi quanh vị trí hiện tại không có thứ cần tìm.",
        parameters={
            "type": "object",
            "properties": {
                "distance": {
                    "type": "integer",
                    "description": "Khoảng cách đi khám phá tính theo block (mặc định 16).",
                },
            },
            "required": [],
        },
    ),
    ToolSpec(
        name="chop_tree",
        description=(
            "Chặt TRỌN VẸN nguyên một hoặc nhiều cái cây từ gốc tới ngọn (gom toàn bộ thân và cành nối liền nhau) "
            "rồi tự nhặt gỗ rơi. Dùng tool này khi người chơi bảo chặt cây (vd: 'chop the tree', 'chặt cây cạnh tôi')."
        ),
        parameters={
            "type": "object",
            "properties": {
                "count": {
                    "type": "integer",
                    "description": "Số lượng CÂY cần chặt trọn vẹn (từ 1 đến 5, mặc định 1).",
                },
                "nearPlayer": {
                    "type": "string",
                    "description": "Tên người chơi để ưu tiên chọn cây gần người đó nhất (tùy chọn).",
                },
                "radius": {
                    "type": "integer",
                    "description": "Bán kính tìm cây tính theo block (mặc định 32).",
                },
            },
            "required": [],
        },
    ),
    ToolSpec(
        name="collect_block",
        description=(
            "Tìm, tự cầm công cụ phù hợp, đào một SỐ LƯỢNG BLOCK cụ thể "
            "(vd: 'stone', 'coal_ore', 'iron_ore', 'dirt', hoặc đúng N cục gỗ) và tự nhặt đồ rơi."
        ),
        parameters={
            "type": "object",
            "properties": {
                "blockName": {
                    "type": "string",
                    "description": "Tên block hoặc nhóm tài nguyên cần đào (vd: 'wood', 'flowers', 'stone', 'iron_ore').",
                },
                "count": {
                    "type": "integer",
                    "description": "Số lượng block cần thu thập (từ 1 đến 32, mặc định 1).",
                },
                "radius": {
                    "type": "integer",
                    "description": "Bán kính tìm kiếm block (mặc định 32).",
                },
            },
            "required": ["blockName"],
        },
    ),
    ToolSpec(
        name="eat_food",
        description="Ăn thức ăn trong túi đồ để hồi thanh đói.",
        parameters={
            "type": "object",
            "properties": {
                "foodName": {
                    "type": "string",
                    "description": "Tên món ăn cụ thể (tùy chọn, để trống để tự chọn món tốt nhất).",
                },
            },
            "required": [],
        },
    ),
    ToolSpec(
        name="equip_item",
        description=(
            "Cầm công cụ/vũ khí lên tay, mặc giáp từ túi đồ, hoặc cởi trang bị đang mặc "
            "(truyền unequip=true) để cất lại vào túi."
        ),
        parameters={
            "type": "object",
            "properties": {
                "itemName": {
                    "type": "string",
                    "description": (
                        "Tên vật phẩm hoặc nhóm cần mặc/cởi (vd: 'stone_pickaxe', 'iron_helmet', "
                        "'shield', hoặc 'armor' khi unequip=true để cởi hết giáp)."
                    ),
                },
                "destination": {
                    "type": "string",
                    "description": "Vị trí trang bị ('hand', 'off-hand', 'head', 'torso', 'legs', 'feet'). Để trống để tự nhận diện.",
                },
                "unequip": {
                    "type": "boolean",
                    "description": "Đặt true để cởi giáp/khiên đang mặc cất về túi đồ (mặc định false).",
                },
            },
            "required": [],
        },
    ),
    ToolSpec(
        name="give_item",
        description=(
            "Chạy lại gần người chơi và thả (ném) vật phẩm cho họ. "
            "Tự động cởi và thả luôn cả giáp đang mặc (hỗ trợ itemName='armor' để cởi & đưa hết giáp) hoặc khiên ở tay phụ."
        ),
        parameters={
            "type": "object",
            "properties": {
                "itemName": {
                    "type": "string",
                    "description": "Tên vật phẩm hoặc nhóm cần đưa (vd: 'armor', 'iron_helmet', 'shield', 'wood', 'flowers').",
                },
                "count": {
                    "type": "integer",
                    "description": "Số lượng muốn thả (mặc định 1; với 'armor' mặc định đưa hết tất cả món giáp đang có).",
                },
                "playerName": {
                    "type": "string",
                    "description": "Tên chính xác của người chơi nhận đồ.",
                },
            },
            "required": ["itemName", "playerName"],
        },
    ),
    ToolSpec(
        name="pickup_items",
        description=(
            "Chạy thẳng vào đúng vị trí vật phẩm rơi dưới đất (kiếm, rìu, gỗ, đồ ăn rơi...) "
            "để nhặt vào túi đồ."
        ),
        parameters={
            "type": "object",
            "properties": {
                "itemName": {
                    "type": "string",
                    "description": (
                        "Từ khóa tên vật phẩm cần nhặt (vd: 'sword', 'axe', 'iron_sword', 'log'). "
                        "Để trống để nhặt tất cả đồ rơi gần đó."
                    ),
                },
                "radius": {
                    "type": "integer",
                    "description": "Bán kính tìm đồ rơi (mặc định 6 cho đồ trước mặt/quanh chân; chỉ dùng 16–32 khi được yêu cầu nhặt diện rộng).",
                },
            },
            "required": [],
        },
    ),
        ToolSpec(
        name="place_block",
        description=(
            "Đặt một block từ túi đồ (như 'crafting_table', 'furnace', 'torch', 'chest') "
            "xuống ô đất trống an toàn gần bot."
        ),
        parameters={
            "type": "object",
            "properties": {
                "blockName": {
                    "type": "string",
                    "description": "Tên block trong túi đồ cần đặt (vd: 'crafting_table', 'furnace', 'torch').",
                },
            },
            "required": ["blockName"],
        },
    ),
    ToolSpec(
        name="craft_item",
        description=(
            "Chế tạo vật phẩm từ nguyên liệu trong túi đồ (vd: 'planks', 'stick', 'crafting_table', "
            "'wooden_pickaxe', 'stone_pickaxe', 'furnace', 'torch'). Tự tìm hoặc đặt crafting_table nếu cần; "
            "nếu thiếu nguyên liệu sẽ trả về danh sách thiếu."
        ),
        parameters={
            "type": "object",
            "properties": {
                "itemName": {
                    "type": "string",
                    "description": "Tên vật phẩm Minecraft cần chế tạo (vd: 'planks', 'stick', 'stone_pickaxe', 'furnace').",
                },
                "count": {
                    "type": "integer",
                    "description": "Số lượng thành phẩm muốn chế tạo (mặc định 1).",
                },
            },
            "required": ["itemName"],
        },
    ),
    ToolSpec(
        name="smelt_item",
        description=(
            "Nung vật phẩm trong lò nung (tự tìm hoặc đặt 'furnace' gần bot, nạp nhiên liệu và lấy thành phẩm). "
            "Nhận cả tên nguyên liệu thô (vd: 'raw_iron', 'beef', 'sand') hoặc thành phẩm ('iron_ingot', 'cooked_beef', 'glass')."
        ),
        parameters={
            "type": "object",
            "properties": {
                "itemName": {
                    "type": "string",
                    "description": "Tên nguyên liệu cần nung hoặc thành phẩm muốn nhận (vd: 'raw_iron', 'iron_ingot', 'beef').",
                },
                "fuelName": {
                    "type": "string",
                    "description": "Tên nhiên liệu cụ thể (vd: 'coal', 'charcoal', 'oak_planks'). Để trống để bot tự chọn.",
                },
                "count": {
                    "type": "integer",
                    "description": "Số lượng cần nung (mặc định 1, tối đa 16).",
                },
            },
            "required": ["itemName"],
        },
    ),
)

TOOL_MAP: dict[str, ToolSpec]={}

#duyệt cmnr 
for tool in TOOLS:
    TOOL_MAP[tool.name] = tool

def to_gemini_tools(tools: tuple[ToolSpec, ...] = TOOLS) -> list[dict[str, Any]]:
    #Format sang gehihi
    return [
        {
            "type": "function",
            "name": tool.name,
            "description": tool.description,
            "parameters": tool.parameters,
        }
        for tool in tools
    ]


def to_groq_tools(tools: tuple[ToolSpec, ...] = TOOLS) -> list[dict[str, Any]]:
    #Format sang groq
    return [
        {
            "type": "function",
            "function": {
                "name": tool.name,
                "description": tool.description,
                "parameters": tool.parameters,
            },
        }
        for tool in tools
    ]

def validate_tool_call(name: str, arguments: Any) -> tuple[bool, str | None]:
    """Kiểm tra tool call do LLM trả về có tồn tại và đủ tham số bắt buộc không."""
    spec = TOOL_MAP.get(name)
    if spec is None:
        return False, f"Tool không tồn tại: '{name}'"

    if not isinstance(arguments, dict):
        return False, f"Tham số của tool '{name}' phải là JSON object (dict)."

    required = spec.parameters.get("required", [])
    missing = [key for key in required if key not in arguments or arguments[key] is None]
    if missing:
        return False, f"Tool '{name}' thiếu tham số bắt buộc: {', '.join(missing)}"

    return True, None