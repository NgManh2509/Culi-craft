import EventEmitter from 'node:events';
import mineflayer from 'mineflayer';
import { getWorldState } from './perception.js';
import {
  pathfinder,
  configureMovements,
  stopMovements,
  scanNearby,
  goToPlayer,
  goToPosition,
  explore,
} from './action/movement.js';

import { chopTree, collectBlock } from './action/gathering.js';
import { craftItem, placeBlock, smeltItem } from './action/crafting.js';
import { eatFood, equipItem, giveItem, pickupItems } from './action/survival.js';
import { attachReflexes } from './action/reflexes.js';

export class MinecraftBotManager extends EventEmitter {
  constructor(mcConfig) {
    super();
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
    this.busy = false;
    this.aborted = false;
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
      version,
      hideErrors: true,
    });

    bot.loadPlugin(pathfinder);
    attachReflexes(bot, { isBusy: () => this.busy });
    this.bot = bot;

    bot.on('login', () => {
      this.status.connected = true;
      this.status.lastError = null;
      console.log(`[MC] Đã đăng nhập thành công (${username}). Đang chờ vào thế giới...`);
    });

    bot.on('spawn', () => {
      this.status.spawned = true;
      this.status.mcVersion = bot.version;
      configureMovements(bot);

      const pos = bot.entity?.position;
      const posText = pos
        ? `(${Math.floor(pos.x)}, ${Math.floor(pos.y)}, ${Math.floor(pos.z)})`
        : '(chưa xác định)';
      console.log(`[MC] Bot đã spawn! Phiên bản: ${bot.version} | Tọa độ: ${posText}`);

      this.emit('event', { type: 'spawn', data: this.getHealth() });
    });

    bot.on('chat', (sender, message) => {
      if (sender === bot.username) return;
      console.log(`[MC Chat] <${sender}> ${message}`);

      if (message.trim().toLowerCase() === 'ping') {
        bot.chat('pong! Minebot đã sẵn sàng.');
      }

      this.emit('event', { type: 'chat', data: { sender, message } });
    });

    bot.on('death', () => {
      this.aborted = true;
      this.busy = false;
      stopMovements(bot);
      console.warn('[MC] Bot đã chết!');
      this.emit('event', { type: 'death', data: {} });
    });

    bot.on('kicked', (reason) => {
      const text = typeof reason === 'string' ? reason : JSON.stringify(reason);
      this.status.connected = false;
      this.status.spawned = false;
      this.aborted = true;
      this.busy = false;
      this.status.lastError = `Bị kick khỏi server: ${text}`;
      console.warn(`[MC] ${this.status.lastError}`);
      this.emit('event', { type: 'kicked', data: { reason: text } });
    });

    bot.on('error', (err) => {
      if (err?.name === 'PartialReadError' || err?.partialReadError) {
        console.warn(`[MC] Bỏ qua lỗi đọc packet (${err.message}). Bot vẫn đang online.`);
        return;
      }

      this.status.lastError = err.message || String(err);

      if (err.code === 'ECONNREFUSED') {
        this.status.connected = false;
        this.status.spawned = false;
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
      this.aborted = true;
      this.busy = false;
      this.bot = null;
      console.log(`[MC] Đã ngắt kết nối khỏi server (${reason || 'end'}).`);
      this.emit('event', { type: 'disconnected', data: { reason: reason || 'end' } });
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

  getState() {
    if (!this.bot || !this.status.spawned) {
      return {
        ok: false,
        statusCode: 503,
        error: 'Bot chưa vào thế giới Minecraft (chưa spawn).',
      };
    }

    return {
      ok: true,
      statusCode: 200,
      state: getWorldState(this.bot),
    };
  }

  async executeAction(action, args = {}) {
    if (!this.bot || !this.status.spawned) {
      return {
        ok: false,
        statusCode: 503,
        error: 'Bot chưa vào thế giới Minecraft (chưa spawn).',
      };
    }

    const ctx = { isAborted: () => this.aborted };
    const handlers = {
      scan_nearby: () => scanNearby(this.bot, args),
      go_to_player: () => goToPlayer(this.bot, args),
      go_to_position: () => goToPosition(this.bot, args),
      explore: () => explore(this.bot, args),
      chop_tree: () => chopTree(this.bot, args, ctx),
      collect_block: () => collectBlock(this.bot, args, ctx),
      eat_food: () => eatFood(this.bot, args),
      equip_item: () => equipItem(this.bot, args),
      give_item: () => giveItem(this.bot, args),
      pickup_items: () => pickupItems(this.bot, args, ctx),
      place_block: () => placeBlock(this.bot, args),
      craft_item: () => craftItem(this.bot, args),
      smelt_item: () => smeltItem(this.bot, args, ctx),
    };

    const handler = handlers[action];
    if (!handler) {
      return {
        ok: false,
        statusCode: 400,
        error: `Action không được hỗ trợ: "${action}"`,
      };
    }

    this.aborted = false;
    this.busy = true;
    try {
      const result = await handler();
      return { statusCode: 200, action, ...result };
    } catch (err) {
      return {
        ok: false,
        statusCode: 500,
        action,
        error: err?.message || String(err),
      };
    } finally {
      this.busy = false;
    }
  }

  stop() {
    if (!this.bot || !this.status.spawned) {
      return {
        ok: false,
        statusCode: 503,
        error: 'Bot chưa vào thế giới Minecraft (chưa spawn).',
      };
    }

    this.aborted = true;
    try {
      this.bot.stopDigging();
    } catch {
      // Bỏ qua nếu bot không đang đào
    }
    return {
      statusCode: 200,
      ...stopMovements(this.bot),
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