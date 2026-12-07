import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

// Xác định đường dẫn tuyệt đối tới file .env ở thư mục gốc dự án (Minebot/.env)
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootEnvPath = path.resolve(__dirname, '../../.env');

dotenv.config({ path: rootEnvPath });

function parsePort(value, fallback, name) {
  const port = Number.parseInt(value ?? String(fallback), 10);
  if (Number.isNaN(port) || port < 1 || port > 65535) {
    throw new Error(`Giá trị ${name} không hợp lệ: "${value}" (phải nằm trong khoảng 1-65535)`);
  }
  return port;
}

export const config = {
  mc: {
    host: process.env.MC_HOST?.trim() || '127.0.0.1',
    port: parsePort(process.env.MC_PORT, 25565, 'MC_PORT'),
    username: process.env.MC_USERNAME?.trim() || 'MinebotAI',
    // Để false thì Mineflayer sẽ tự phát hiện phiên bản server Minecraft
    version: process.env.MC_VERSION?.trim() || false,
    ownerUsername: process.env.OWNER_USERNAME?.trim() || '',
  },
  bridge: {
    host: process.env.BRIDGE_HOST?.trim() || '127.0.0.1',
    port: parsePort(process.env.BRIDGE_PORT, 3001, 'BRIDGE_PORT'),
  },
};
