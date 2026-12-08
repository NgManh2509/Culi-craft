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
            "Quét các block tài nguyên (gỗ, đá, quặng, bàn chế tạo, lò nung, rương...) "
            "và danh sách người chơi xung quanh bot."
        ),
        parameters={
            "type": "object",
            "properties": {
                "target": {
                    "type": "string",
                    "description": (
                        "Từ khóa block cần tìm (vd: 'wood', 'iron_ore', 'crafting_table'). "
                        "Để trống để quét các block quan trọng mặc định."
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