import mineflayer from 'mineflayer';

export class MinecraftBotManager {
  constructor(mcConfig) {
    this.mcConfig = mcConfig;
    this.bot = null;
    this.status = {
      connected: false,
      spawned: false,
      username: mcConfig.username,
      mcVersion: null,
      host: mcConfig.host,
      port: mcConfig.port,
      lastError: null,
    };
  }

  connect() {
    if (this.bot) {
      return;
    }

    const { host, port, username, version } = this.mcConfig;
    console.log(`[MC] Đang kết nối tới ${host}:${port} với tên "${username}"...`);

    const bot = mineflayer.createBot({
      host,
      port,
      username,
      version, // false = tự nhận phiên bản server (hỗ trợ 1.20.4 / 1.21.1 / 1.21.4)
    });

    this.bot = bot;

    bot.on('login', () => {
      this.status.connected = true;
      this.status.lastError = null;
      console.log(`[MC] Đã đăng nhập thành công (${username}). Đang chờ vào thế giới...`);
    });

    bot.once('spawn', () => {
      this.status.spawned = true;
      this.status.mcVersion = bot.version;
      const pos = bot.entity?.position;
      const posText = pos
        ? `(${Math.floor(pos.x)}, ${Math.floor(pos.y)}, ${Math.floor(pos.z)})`
        : '(chưa xác định)';
      console.log(`[MC] Bot đã spawn! Phiên bản: ${bot.version} | Tọa độ: ${posText}`);
    });

    bot.on('chat', (sender, message) => {
      // Bỏ qua tin nhắn do chính bot gửi để tránh lặp vô hạn
      if (sender === bot.username) return;
      console.log(`[MC Chat] <${sender}> ${message}`);

      // Phản hồi kiểm tra nhanh ở Phase 0
      if (message.trim().toLowerCase() === 'ping') {
        bot.chat('pong! Minebot đã sẵn sàng.');
      }
    });

    bot.on('kicked', (reason) => {
      const text = typeof reason === 'string' ? reason : JSON.stringify(reason);
      this.status.connected = false;
      this.status.spawned = false;
      this.status.lastError = `Bị kick khỏi server: ${text}`;
      console.warn(`[MC] ${this.status.lastError}`);
    });

    bot.on('error', (err) => {
      this.status.connected = false;
      this.status.spawned = false;
      this.status.lastError = err.message || String(err);

      if (err.code === 'ECONNREFUSED') {
        console.error(
          `[MC] Không kết nối được tới ${host}:${port}. ` +
            'Hãy kiểm tra bạn đã bật "Open to LAN" và điền đúng MC_PORT trong file .env chưa!'
        );
      } else {
        console.error(`[MC] Lỗi kết nối: ${this.status.lastError}`);
      }
    });

    bot.on('end', (reason) => {
      this.status.connected = false;
      this.status.spawned = false;
      this.bot = null;
      console.log(`[MC] Đã ngắt kết nối khỏi server (${reason || 'end'}).`);
    });
  }

  getHealth() {
    const pos = this.bot?.entity?.position;
    return {
      ...this.status,
      position: pos
        ? { x: Math.round(pos.x), y: Math.round(pos.y), z: Math.round(pos.z) }
        : null,
    };
  }

  sendChat(message) {
    if (!this.bot || !this.status.spawned) {
      return {
        ok: false,
        statusCode: 503,
        error: 'Bot chưa vào thế giới Minecraft (chưa spawn).',
      };
    }

    const cleaned = String(message ?? '').trim();
    if (!cleaned) {
      return {
        ok: false,
        statusCode: 400,
        error: 'Nội dung tin nhắn (message) không được để trống.',
      };
    }

    this.bot.chat(cleaned);
    console.log(`[Bridge -> MC Chat] ${cleaned}`);
    return {
      ok: true,
      statusCode: 200,
      sent: cleaned,
    };
  }

  disconnect() {
    if (this.bot) {
      this.bot.quit('Bridge đang tắt');
      this.bot = null;
    }
  }
}
