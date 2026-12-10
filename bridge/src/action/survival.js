//hành động để sinh tồn, gồm là ăn, mặc giáp, cầm đồ, vứt đồ, nhặt đồ rơi
import pathfinderPkg from 'mineflayer-pathfinder';
import { FLOWERS, goToPlayer, gotoWithTimeout } from './movement.js';

const { GoalBlock, GoalNear } = pathfinderPkg.goals;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const TOXIC_FOODS = new Set([
    'poisonous_potato',
    'spider_eye',
    'pufferfish',
    'rotten_flesh',
    'chicken',
    'suspicious_stew',
    'chorus_fruit',
]);

const EQUIP_SLOTS = [
    ['head', 5],
    ['torso', 6],
    ['legs', 7],
    ['feet', 8],
    ['off-hand', 45],
];

const ARMOR_SLOTS = ['head', 'torso', 'legs', 'feet'];

function isArmorName(name) {
    return (
        name.endsWith('_helmet') ||
        name.endsWith('_chestplate') ||
        name.endsWith('_leggings') ||
        name.endsWith('_boots') ||
        name === 'turtle_helmet' ||
        name === 'elytra'
    );
}

function getEquippedEntries(bot) {
    const slots = bot.inventory?.slots || [];
    const entries = [];
    for (const [slotName, idx] of EQUIP_SLOTS) {
        const item = slots[idx];
        if (item) entries.push({ slotName, item });
    }
    return entries;
}

function filterItemsByKeyword(items, itemName) {
    const keyword = String(itemName || '').trim().toLowerCase().replace(/^minecraft:/, '');
    if (!keyword) return items;

    const exact = items.filter((it) => it.name === keyword);
    if (exact.length > 0) return exact;

    if (['armor', 'armour', 'giáp', 'giap'].includes(keyword)) {
        return items.filter((it) => isArmorName(it.name));
    }
    if (['wood', 'log', 'go', 'gỗ'].includes(keyword)) {
        return items.filter((it) => it.name.endsWith('_log'));
    }
    if (['flower', 'flowers', 'hoa'].includes(keyword)) {
        return items.filter((it) => FLOWERS.has(it.name));
    }
    if (['kiếm', 'kiem', 'sword'].includes(keyword)) {
        return items.filter((it) => it.name.includes('sword'));
    }
    if (['rìu', 'riu', 'axe'].includes(keyword)) {
        return items.filter((it) => it.name.includes('_axe') || it.name === 'axe');
    }
    if (['cúp', 'cup', 'pickaxe'].includes(keyword)) {
        return items.filter((it) => it.name.includes('pickaxe'));
    }
    if (['khiên', 'khien', 'shield'].includes(keyword)) {
        return items.filter((it) => it.name === 'shield');
    }
    return items.filter((it) => it.name.includes(keyword));
}

function findInventoryItems(bot, itemName) {
    return filterItemsByKeyword(bot.inventory.items(), itemName);
}

function inferDestination(itemName, destination) {
    if (destination) return destination;
    if (itemName.endsWith('_helmet') || itemName === 'turtle_helmet') return 'head';
    if (itemName.endsWith('_chestplate') || itemName === 'elytra') return 'torso';
    if (itemName.endsWith('_leggings')) return 'legs';
    if (itemName.endsWith('_boots')) return 'feet';
    if (itemName === 'shield') return 'off-hand';
    return 'hand';
}

export async function eatFood(bot, { foodName = '', allowToxic = false } = {}) {
    if ((bot.food ?? 20) >= 20) {
        return { ok: true, skipped: true, message: 'Bot đang no (20/20), chưa cần ăn.' };
    }

    const foodsByName = bot.registry.foodsByName || {};
    const keyword = String(foodName || '').trim().toLowerCase().replace(/^minecraft:/, '');

    const allFoods = [...bot.inventory.items()];
    const offHandItem = bot.inventory?.slots?.[45];
    if (offHandItem) allFoods.push(offHandItem);

    let candidates = allFoods.filter((it) => Boolean(foodsByName[it.name]));

    if (keyword) {
        candidates = candidates.filter(
            (it) => it.name === keyword || it.name.includes(keyword)
        );
    } else {
        if (!allowToxic) {
            candidates = candidates.filter((it) => !TOXIC_FOODS.has(it.name));
        }
        candidates.sort((a, b) => {
            const qa = foodsByName[a.name]?.effectiveQuality ?? foodsByName[a.name]?.foodPoints ?? 0;
            const qb = foodsByName[b.name]?.effectiveQuality ?? foodsByName[b.name]?.foodPoints ?? 0;
            return qb - qa;
        });
    }

    if (candidates.length === 0) {
        return {
            ok: false,
            error: keyword
                ? `Không có thức ăn "${keyword}" trong túi đồ.`
                : 'Không có thức ăn an toàn nào trong túi đồ.',
        };
    }

    const chosen = candidates[0];
    const foodBefore = Math.round(bot.food ?? 0);
    await bot.equip(chosen, 'hand');
    await bot.consume();

    return {
        ok: true,
        ate: chosen.name,
        foodBefore,
        foodAfter: Math.round(bot.food ?? 0),
        message: `Đã ăn ${chosen.name} (đói: ${foodBefore} -> ${Math.round(bot.food ?? 0)}/20).`,
    };
}

export async function equipItem(bot, { itemName = '', destination = '', unequip = false } = {}) {
    const keyword = String(itemName || '').trim().toLowerCase().replace(/^minecraft:/, '');
    const isUnequip = Boolean(unequip) || String(destination).trim().toLowerCase() === 'unequip';

    if (isUnequip) {
        const equipped = getEquippedEntries(bot);
        let slotsToUnequip = [];

        if (['armor', 'armour', 'giáp', 'giap'].includes(keyword) || (!keyword && !destination)) {
            slotsToUnequip = equipped
                .filter((e) => ARMOR_SLOTS.includes(e.slotName))
                .map((e) => e.slotName);
        } else if (['head', 'torso', 'legs', 'feet', 'off-hand', 'hand'].includes(destination)) {
            slotsToUnequip = [destination];
        } else if (['head', 'torso', 'legs', 'feet', 'off-hand', 'hand'].includes(keyword)) {
            slotsToUnequip = [keyword];
        } else {
            const matchedItems = new Set(filterItemsByKeyword(equipped.map((e) => e.item), keyword));
            slotsToUnequip = equipped
                .filter((e) => matchedItems.has(e.item))
                .map((e) => e.slotName);
        }

        if (slotsToUnequip.length === 0) {
            return { ok: false, error: `Bot không đang mặc/cầm "${itemName || destination}" để tháo.` };
        }

        const removed = [];
        for (const slotName of slotsToUnequip) {
            await bot.unequip(slotName);
            removed.push(slotName);
        }
        return {
            ok: true,
            unequipped: removed,
            message: `Đã cởi trang bị ở vị trí: ${removed.join(', ')}.`,
        };
    }

    if (!itemName) {
        return { ok: false, error: 'Thiếu tên vật phẩm cần trang bị (itemName).' };
    }

    const matches = findInventoryItems(bot, itemName);
    if (matches.length === 0) {
        return { ok: false, error: `Không tìm thấy "${itemName}" trong túi đồ.` };
    }

    const item = matches[0];
    const dest = inferDestination(item.name, destination);
    await bot.equip(item, dest);

    return {
        ok: true,
        equipped: item.name,
        destination: dest,
        message: `Đã trang bị ${item.name} vào vị trí "${dest}".`,
    };
}

export async function giveItem(bot, { itemName, count, playerName } = {}) {
    if (!itemName) {
        return { ok: false, error: 'Thiếu tên vật phẩm cần đưa (itemName).' };
    }
    if (!playerName) {
        return { ok: false, error: 'Thiếu tên người chơi nhận đồ (playerName).' };
    }

    const keyword = String(itemName).trim().toLowerCase().replace(/^minecraft:/, '');
    const invMatches = findInventoryItems(bot, itemName);
    const equippedEntries = getEquippedEntries(bot);
    const matchedEquippedSet = new Set(
        filterItemsByKeyword(equippedEntries.map((e) => e.item), itemName)
    );
    const equipMatches = equippedEntries.filter((e) => matchedEquippedSet.has(e.item));

    const totalAvailable =
        invMatches.reduce((sum, it) => sum + it.count, 0) +
        equipMatches.reduce((sum, e) => sum + e.item.count, 0);

    if (totalAvailable === 0) {
        return { ok: false, error: `Không có "${itemName}" trong túi đồ hay trên người để đưa.` };
    }

    const isGroupAll = ['armor', 'armour', 'giáp', 'giap', 'flowers'].includes(keyword);
    const defaultCount = isGroupAll ? totalAvailable : 1;
    const requested = Math.max(1, Number(count) || defaultCount);
    const amountToGive = Math.min(requested, totalAvailable);

    const moveRes = await goToPlayer(bot, { playerName, range: 2, allowTp: true });
    if (!moveRes.ok) {
        return {
            ok: false,
            error: `Không tới được chỗ ${playerName} để thả đồ: ${moveRes.error}`,
        };
    }

    const targetEntity = bot.players[playerName]?.entity;
    if (targetEntity) {
        await bot.lookAt(targetEntity.position.offset(0, 1.2, 0), true);
    }

    let remaining = amountToGive;
    const tossedItems = [];

    for (const { slotName, item } of equipMatches) {
        if (remaining <= 0) break;
        const dropCount = Math.min(remaining, item.count);
        if (dropCount >= item.count) {
            await bot.tossStack(item);
        } else {
            await bot.unequip(slotName);
            await bot.toss(item.type, null, dropCount);
        }
        tossedItems.push({ name: item.name, count: dropCount });
        remaining -= dropCount;
    }

    for (const item of invMatches) {
        if (remaining <= 0) break;
        const dropCount = Math.min(remaining, item.count);
        await bot.toss(item.type, null, dropCount);
        tossedItems.push({ name: item.name, count: dropCount });
        remaining -= dropCount;
    }

    const summary = tossedItems.map((t) => `${t.name} x${t.count}`).join(', ');
    return {
        ok: true,
        givenTo: playerName,
        items: tossedItems,
        totalGiven: amountToGive,
        message: `Đã thả ${summary} cho ${playerName}!`,
    };
}

function snapshotInventory(bot) {
    const map = new Map();
    for (const it of bot.inventory.items()) {
        map.set(it.name, (map.get(it.name) || 0) + it.count);
    }
    return map;
}

function getDroppedItemName(entity) {
    try {
        const dropped = typeof entity.getDroppedItem === 'function' ? entity.getDroppedItem() : null;
        if (dropped?.name) return dropped.name;
    } catch {
        // Metadata chưa đồng bộ kịp ở tick đầu
    }
    return 'dropped_item';
}

function matchesItemKeyword(itemName, keyword) {
    const cleaned = keyword.replace(/^minecraft:/, '');
    if (!cleaned || ['item', 'items', 'drop', 'drops', 'all', 'do roi', 'đồ rơi'].includes(cleaned)) {
        return true;
    }
    const lower = itemName.toLowerCase();
    if (['wood', 'log', 'go', 'gỗ'].includes(cleaned)) return lower.endsWith('_log');
    if (['flower', 'flowers', 'hoa'].includes(cleaned)) return FLOWERS.has(lower);
    if (['kiếm', 'kiem', 'sword'].includes(cleaned)) return lower.includes('sword');
    if (['rìu', 'riu', 'axe'].includes(cleaned)) return lower.includes('_axe') || lower === 'axe';
    if (['cúp', 'cup', 'pickaxe'].includes(cleaned)) return lower.includes('pickaxe');
    return lower.includes(cleaned);
}

async function gotoDropPos(bot, pos, timeoutMs = 8_000) {
    const gx = Math.floor(pos.x);
    const gy = Math.floor(pos.y);
    const gz = Math.floor(pos.z);

    for (const goal of [new GoalBlock(gx, gy, gz), new GoalNear(gx, gy, gz, 1)]) {
        const res = await gotoWithTimeout(bot, goal, timeoutMs);
        if (res.ok) return true;
        if (res.stopped) return false;
    }
    return false;
}

async function walkOntoEntity(bot, entityId, maxMs = 950, isAborted = () => false) {
    const deadline = Date.now() + maxMs;
    try {
        while (Date.now() < deadline && !isAborted()) {
            const live = bot.entities[entityId];
            if (!live || !live.position) return true;

            const dx = live.position.x - bot.entity.position.x;
            const dy = Math.abs(live.position.y - bot.entity.position.y);
            const dz = live.position.z - bot.entity.position.z;
            const horizDist = Math.hypot(dx, dz);
            if (horizDist > 3.0 || dy > 1.2) break;
            if (horizDist < 0.25) {
                bot.setControlState('forward', false);
                await sleep(100);
                continue;
            }

            await bot.lookAt(live.position.offset(0, 0.2, 0), true);
            bot.setControlState('forward', true);
            await sleep(80);
        }
    } finally {
        bot.setControlState('forward', false);
    }
    return !bot.entities[entityId];
}

export async function pickupItems(
    bot,
    { itemName = '', radius = 6, timeoutMs = 25_000 } = {},
    { isAborted = () => false } = {}
) {
    const keyword = String(itemName || '').trim().toLowerCase();
    const maxDist = Math.max(2, Math.min(Number(radius) || 6, 32));
    const before = snapshotInventory(bot);
    const deadline = Date.now() + timeoutMs;

    const targets = Object.values(bot.entities)
        .filter((e) => {
            if (!e || !e.position) return false;
            if (e.name !== 'item' && e.name !== 'item_stack') return false;
            if (e.position.distanceTo(bot.entity.position) > maxDist) return false;
            return matchesItemKeyword(getDroppedItemName(e), keyword);
        })
        .sort(
            (a, b) =>
                a.position.distanceTo(bot.entity.position) -
                b.position.distanceTo(bot.entity.position)
        );

    if (targets.length === 0) {
        return {
            ok: false,
            error: keyword
                ? `Không thấy vật phẩm rơi "${keyword}" trong bán kính ${maxDist} block.`
                : `Không có vật phẩm rơi nào trong bán kính ${maxDist} block.`,
        };
    }

    for (const ent of targets) {
        if (isAborted()) {
            return { ok: false, stopped: true, error: 'Đã dừng nhặt đồ theo yêu cầu.' };
        }
        if (Date.now() > deadline) break;

        const live = bot.entities[ent.id];
        if (!live || !live.position) continue;

        await gotoDropPos(bot, live.position, 8_000);
        if (isAborted()) {
            return { ok: false, stopped: true, error: 'Đã dừng nhặt đồ theo yêu cầu.' };
        }

        if (bot.entities[ent.id]) {
            await walkOntoEntity(bot, ent.id, 950, isAborted);
        }
    }

    await sleep(250);
    const after = snapshotInventory(bot);
    const pickedUp = [];
    for (const [name, count] of after.entries()) {
        const diff = count - (before.get(name) || 0);
        if (diff > 0) pickedUp.push({ name, count: diff });
    }

    if (pickedUp.length === 0) {
        return {
            ok: false,
            pickedUp: [],
            error: 'Đã đi tới gần nhưng chưa nhặt được món đồ (có thể túi đầy hoặc bị kẹt vật cản).',
        };
    }

    const summary = pickedUp.map((p) => `${p.name} x${p.count}`).join(', ');
    return {
        ok: true,
        pickedUp,
        message: `Đã nhặt được: ${summary}!`,
    };
}