import os
from pathlib import Path
from dotenv import load_dotenv

ROOT_DIR = Path(__file__).resolve().parent.parent
load_dotenv(ROOT_DIR / ".env")

BRIDGE_HOST = os.getenv("BRIDGE_HOST", "127.0.0.1").strip() or "127.0.0.1"
BRIDGE_PORT = int(os.getenv("BRIDGE_PORT", "3001").strip() or "3001")
BRIDGE_BASE_URL = f"http://{BRIDGE_HOST}:{BRIDGE_PORT}"
BRIDGE_WS_URL = f"ws://{BRIDGE_HOST}:{BRIDGE_PORT}/events"
OWNER_USERNAME = os.getenv("OWNER_USERNAME", "").strip()
MC_USERNAME = os.getenv("MC_USERNAME", "MinebotAI").strip() or "MinebotAI"

LLM_PRIMARY = os.getenv("LLM_PRIMARY", "gemini").strip().lower() or "gemini"

GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "").strip()
GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite").strip() or "gemini-3.5-flash-lite"

GROQ_API_KEY = os.getenv("GROQ_API_KEY", "").strip()
GROQ_MODEL = os.getenv("GROQ_MODEL", "qwen/qwen3.8-27b").strip() or "qwen/qwen3.8-27b"

LLM_TEMPERATURE = float(os.getenv("LLM_TEMPERATURE", "0.2").strip() or "0.2")
LLM_TIMEOUT_SECONDS = float(os.getenv("LLM_TIMEOUT_SECONDS", "40").strip() or "40")
LLM_COOLDOWN_SECONDS = int(os.getenv("LLM_COOLDOWN_SECONDS", "60").strip() or "60")
MAX_AGENT_STEPS = int(os.getenv("MAX_AGENT_STEPS", "30").strip() or "15")