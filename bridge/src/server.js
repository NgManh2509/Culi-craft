import http from 'node:http';
import { config } from './config.js';
import { MinecraftBotManager } from './minecraftBot.js';
import { WebSocketServer, WebSocket } from 'ws';

const botManager = new MinecraftBotManager(config.mc);

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1_000_000) {
        reject(new Error('Request body quá lớn'));
      }
    });
    req.on('end', () => {
      if (!raw.trim()) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Body không phải JSON hợp lệ'));
      }
    });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

  if (req.method === 'GET' && url.pathname === '/health') {
    return sendJson(res, 200, {
      ok: true,
      bridge: 'online',
      bot: botManager.getHealth(),
    });
  }

  if (req.method === 'POST' && url.pathname === '/chat') {
    try {
      const body = await readJsonBody(req);
      const result = botManager.sendChat(body.message);
      return sendJson(res, result.statusCode, result);
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  if (req.method === 'GET' && url.pathname === '/state') {
    const result = botManager.getState();
    return sendJson(res, result.statusCode, result);
  }

  if (req.method === 'POST' && url.pathname === '/action') {
    try {
      const body = await readJsonBody(req);
      if (!body.action) {
        return sendJson(res, 400, { ok: false, error: 'Thiếu trường "action".' });
      }
      const result = await botManager.executeAction(body.action, body.args);
      return sendJson(res, result.statusCode, result);
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  if (req.method === 'POST' && url.pathname === '/stop') {
    const result = botManager.stop();
    return sendJson(res, result.statusCode, result);
  }

  return sendJson(res, 404, {
    ok: false,
    error: `Không tìm thấy đường dẫn ${req.method} ${url.pathname}`,
  });
});

const wss = new WebSocketServer({ server, path: '/events' });

wss.on('connection', (ws) => {
  console.log('[Bridge WS] Connected');
  ws.send(
    JSON.stringify({
      type: 'connected',
      timestamp: Date.now(),
      data: botManager.getHealth(),
    })
  );

  ws.on('close', () => {
    console.log('[Bridge WS] Disconnected');
  });
});

botManager.on('event', (evt) => {
  const payload = JSON.stringify({ ...evt, timestamp: Date.now() });
  for (const client of wss.clients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(payload);
    }
  }
});

server.listen(config.bridge.port, config.bridge.host, () => {
  console.log(
    `[Bridge] Đang lắng nghe tại http://${config.bridge.host}:${config.bridge.port}`
  );

  if (process.env.BRIDGE_SKIP_MC === '1') {
    console.log('[Bridge] Chế độ BRIDGE_SKIP_MC=1: bỏ qua kết nối Minecraft.');
    return;
  }

  botManager.connect();
});

process.on('SIGINT', () => {
  console.log('\n[Bridge] Đang dừng Bridge và ngắt kết nối Bot...');
  botManager.disconnect();
  wss.close();
  server.close(() => process.exit(0));
});
