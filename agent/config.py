import os
from pathlib import Path
from dotenv import load_dotenv

# Tải file .env dùng chung ở thư mục gốc dự án
ROOT_DIR = Path(__file__).resolve().parent.parent
load_dotenv(ROOT_DIR / ".env")

BRIDGE_HOST = os.getenv("BRIDGE_HOST", "127.0.0.1").strip() or "127.0.0.1"
BRIDGE_PORT = int(os.getenv("BRIDGE_PORT", "3001").strip() or "3001")
BRIDGE_BASE_URL = f"http://{BRIDGE_HOST}:{BRIDGE_PORT}"
BRIDGE_WS_URL = f"ws://{BRIDGE_HOST}:{BRIDGE_PORT}/events"
OWNER_USERNAME = os.getenv("OWNER_USERNAME", "").strip()
