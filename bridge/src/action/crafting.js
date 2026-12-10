import pathfinderPkg from 'mineflayer-pathfinder';
import { Vec3 } from 'vec3';
import { gotoWithTimeout } from './movement.js';

const { GoalNear } = pathfinderPkg.goals;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const SMELT_OUTPUT_TO_INPUTS = {
    iron_ingot: ['raw_iron', 'iron_ore', 'deepslate_iron_ore'],
    gold_ingot: ['raw_gold', 'gold_ore', 'deepslate_gold_ore'],
    copper_ingot: ['raw_copper', 'copper_ore', 'deepslate_copper_ore'],
    stone: ['cobblestone'],
    smooth_stone: ['stone'],
    glass: ['sand', 'red_sand'],
    brick: ['clay_ball'],
    terracotta: ['clay'],
    charcoal: ['oak_log', 'birch_log', 'spruce_log', 'jungle_log', 'acacia_log', 'dark_oak_log', 'mangrove_log', 'cherry_log'],
    cooked_beef: ['beef'],
    cooked_porkchop: ['porkchop'],
    cooked_chicken: ['chicken'],
    cooked_mutton: ['mutton'],
    cooked_cod: ['cod'],
    cooked_salmon: ['salmon'],
    baked_potato: ['potato'],
    dried_kelp: ['kelp'],
};

const FUEL_CAPACITY = [
    ['coal_block', 80],
    ['blaze_rod', 12],
    ['coal', 8],
    ['charcoal', 8],
];

const PLACEABLE_AIR = new Set(['air', 'cave_air', 'void_air', 'short_grass', 'grass', 'tall_grass', 'fern', 'snow']);

function normalizeItemName(raw) {
    return String(raw || '').trim().toLowerCase().replace(/^minecraft:/, '');
}

function resolveCraftItemName(bot, rawName) {
    const cleaned = normalizeItemName(rawName);
    if (!cleaned) return '';

    if (['planks', 'wood_planks', 'wooden_planks', 'van', 'ván'].includes(cleaned)) {
        const logCounts = new Map();
        for (const it of bot.inventory.items()) {
            if (it.name.endsWith('_log') || it.name.endsWith('_stem')) {
                logCounts.set(it.name, (logCounts.get(it.name) || 0) + it.count);
            }
        }
        const bestLog = [...logCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
        if (bestLog) {
            const prefix = bestLog.replace(/_(log|stem)$/, '');
            const candidate = `${prefix}_planks`;
            if (bot.registry.itemsByName[candidate]) return candidate;
        }
        return 'oak_planks';
    }
    if (['sticks', 'gậy', 'gay'].includes(cleaned)) return 'stick';
    if (['ban che tao', 'bàn chế tạo', 'workbench'].includes(cleaned)) return 'crafting_table';
    if (['lo nung', 'lò nung'].includes(cleaned)) return 'furnace';
    if (['duoc', 'đuốc'].includes(cleaned)) return 'torch';

    if (bot.registry.itemsByName[cleaned]) return cleaned;
    if (cleaned.endsWith('s') && bot.registry.itemsByName[cleaned.slice(0, -1)]) {
        return cleaned.slice(0, -1);
    }
    return cleaned;
}

function findSafePlacementSpot(bot) {
    const origin = bot.entity.position.floored();
    const candidates = [];

    for (let r = 1; r <= 3; r++) {
        for (let dx = -r; dx <= r; dx++) {
            for (let dz = -r; dz <= r; dz++) {
                if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
                for (let dy = -1; dy <= 1; dy++) {
                    const targetPos = origin.offset(dx, dy, dz);
                    const belowPos = targetPos.offset(0, -1, 0);
                    const abovePos = targetPos.offset(0, 1, 0);

                    const targetBlk = bot.blockAt(targetPos);
                    const belowBlk = bot.blockAt(belowPos);
                    const aboveBlk = bot.blockAt(abovePos);
                    if (!targetBlk || !belowBlk) continue;
                    if (!PLACEABLE_AIR.has(targetBlk.name)) continue;
                    if (aboveBlk && !PLACEABLE_AIR.has(aboveBlk.name)) continue;
                    if (belowBlk.boundingBox !== 'block') continue;

                    const dist = bot.entity.position.distanceTo(targetPos.offset(0.5, 0.5, 0.5));
                    if (dist < 1.2 || dist > 4.2) continue;
                    candidates.push({ refBlock: belowBlk, targetPos, dist });
                }
            }
        }
    }

    candidates.sort((a, b) => a.dist - b.dist);
    return candidates[0] || null;
}

export async function placeBlock(bot, { blockName } = {}) {
    const name = resolveCraftItemName(bot, blockName);
    if (!name) {
        return { ok: false, error: 'Thiếu tên block cần đặt (blockName).' };
    }

    const item = bot.inventory.items().find((it) => it.name === name || it.name.includes(name));
    if (!item) {
        return { ok: false, error: `Trong túi không có "${name}" để đặt.` };
    }

    const spot = findSafePlacementSpot(bot);
    if (!spot) {
        return { ok: false, error: `Không tìm thấy ô đất trống an toàn gần bot để đặt "${item.name}".` };
    }

    await bot.equip(item, 'hand');
    bot.setControlState('sneak', true);
    try {
        await bot.placeBlock(spot.refBlock, new Vec3(0, 1, 0));
    } finally {
        bot.setControlState('sneak', false);
    }

    await sleep(150);
    const pos = { x: spot.targetPos.x, y: spot.targetPos.y, z: spot.targetPos.z };
    return {
        ok: true,
        placed: item.name,
        position: pos,
        message: `Đã đặt ${item.name} tại (${pos.x}, ${pos.y}, ${pos.z})!`,
    };
}

const RARE_INGREDIENT_PATTERN = /blackstone|deepslate|crimson|warped|mangrove|cherry|bamboo/;

function summarizeMissingIngredients(bot, recipes, desiredCount) {
    let bestMissing = null;

    for (const recipe of recipes) {
        const craftOps = Math.ceil(desiredCount / (recipe.result?.count || 1));
        const missing = [];
        let totalMissingQty = 0;
        let rarityPenalty = 0;

        for (const d of recipe.delta || []) {
            if (d.count >= 0) continue;
            const need = Math.abs(d.count) * craftOps;
            const have = bot.inventory.count(d.id, d.metadata);
            const itemInfo = bot.registry.items[d.id];
            const itemName = itemInfo?.name || String(d.id);
            if (have < need) {
                missing.push({
                    name: itemName,
                    need,
                    have,
                    missing: need - have,
                });
                totalMissingQty += need - have;
                if (RARE_INGREDIENT_PATTERN.test(itemName)) rarityPenalty += 0.5;
            }
        }

        const score = totalMissingQty + rarityPenalty;
        if (!bestMissing || score < bestMissing.score) {
            bestMissing = { score, totalMissingQty, missing, requiresTable: Boolean(recipe.requiresTable) };
        }
    }

    return bestMissing;
}

async function ensureNearbyBlock(bot, blockName, radius = 24) {
    const blockType = bot.registry.blocksByName[blockName];
    if (!blockType) return { ok: false, error: `Không tồn tại loại block "${blockName}".` };

    let found = bot.findBlock({ matching: blockType.id, maxDistance: radius });
    if (!found) {
        const hasInInv = bot.inventory.items().some((it) => it.name === blockName);
        if (!hasInInv) {
            return {
                ok: false,
                missingBlock: blockName,
                error: `Cần ${blockName} nhưng không có gần đây hay trong túi đồ.`,
            };
        }
        const placed = await placeBlock(bot, { blockName });
        if (!placed.ok) return placed;
        found = bot.blockAt(new Vec3(placed.position.x, placed.position.y, placed.position.z));
        if (!found || found.name !== blockName) {
            found = bot.findBlock({ matching: blockType.id, maxDistance: 6 });
        }
    }

    if (!found) {
        return { ok: false, error: `Không tìm thấy ${blockName} sau khi đặt.` };
    }

    if (bot.entity.position.distanceTo(found.position.offset(0.5, 0.5, 0.5)) > 3.8) {
        const moveRes = await gotoWithTimeout(
            bot,
            new GoalNear(found.position.x, found.position.y, found.position.z, 2),
            15_000
        );
        if (!moveRes.ok) {
            return { ok: false, error: `Không đi tới được ${blockName}: ${moveRes.error}` };
        }
    }

    return { ok: true, block: found };
}

export async function craftItem(bot, { itemName, count = 1 } = {}) {
    const resolvedName = resolveCraftItemName(bot, itemName);
    if (!resolvedName) {
        return { ok: false, error: 'Thiếu tên vật phẩm cần chế tạo (itemName).' };
    }

    const item = bot.registry.itemsByName[resolvedName];
    if (!item) {
        return { ok: false, error: `Không tìm thấy vật phẩm "${itemName}" trong minecraft-data.` };
    }

    const desiredCount = Math.max(1, Math.min(Number(count) || 1, 64));

    // Ưu tiên kiểm tra công thức 2x2 trong túi trước
    let craftable = bot.recipesFor(item.id, null, desiredCount, null);
    let tableBlock = null;

    if (craftable.length === 0) {
        const allWithTable = bot.recipesAll(item.id, null, true);
        if (allWithTable.length === 0) {
            return { ok: false, error: `"${resolvedName}" không có công thức chế tạo (có thể cần nung lò hoặc đào).` };
        }

        const missingInfo = summarizeMissingIngredients(bot, allWithTable, desiredCount);
        if (missingInfo && missingInfo.totalMissingQty > 0) {
            const missingText = missingInfo.missing
                .map((m) => `${m.name} (thiếu ${m.missing}, đang có ${m.have}/${m.need})`)
                .join(', ');
            return {
                ok: false,
                needsCraftingTable: allWithTable.every((r) => r.requiresTable),
                missing: missingInfo.missing,
                error: `Không đủ nguyên liệu chế tạo ${desiredCount} ${resolvedName}: ${missingText}.`,
            };
        }

        const needsTable = allWithTable.every((r) => r.requiresTable);
        if (needsTable) {
            const tableRes = await ensureNearbyBlock(bot, 'crafting_table', 24);
            if (!tableRes.ok) {
                return {
                    ok: false,
                    needsCraftingTable: true,
                    missing: [],
                    error: tableRes.error,
                };
            }
            tableBlock = tableRes.block;
            craftable = bot.recipesFor(item.id, null, desiredCount, tableBlock);
        }

        if (craftable.length === 0) {
            return {
                ok: false,
                missing: missingInfo?.missing || [],
                error: `Không đủ nguyên liệu chế tạo ${desiredCount} ${resolvedName}.`,
            };
        }
    }

    const recipe = craftable[0];
    const craftOps = Math.ceil(desiredCount / (recipe.result?.count || 1));
    const produced = craftOps * (recipe.result?.count || 1);

    for (let i = 0; i < craftOps; i++) {
        await bot.craft(recipe, 1, tableBlock);
        if (i + 1 < craftOps) await sleep(150);
    }
    return {
        ok: true,
        crafted: resolvedName,
        count: produced,
        usedTable: Boolean(tableBlock),
        message: `Đã chế tạo ${produced} ${resolvedName}!`,
    };
}

function getFuelCapacity(itemName) {
    const entry = FUEL_CAPACITY.find(([n]) => n === itemName);
    if (entry) return entry[1];
    if (itemName.endsWith('_planks') || itemName.endsWith('_log') || itemName.endsWith('_stem')) return 1.5;
    if (itemName === 'stick') return 0.5;
    return 0;
}

function pickFuelItem(bot, fuelName, countToSmelt) {
    const items = bot.inventory.items();
    const cleaned = normalizeItemName(fuelName);

    if (cleaned) {
        const match = items.find((it) => it.name === cleaned || it.name.includes(cleaned));
        if (!match) return null;
        const cap = getFuelCapacity(match.name) || 1;
        return { item: match, fuelCount: Math.min(match.count, Math.max(1, Math.ceil(countToSmelt / cap))) };
    }

    for (const [name, cap] of FUEL_CAPACITY) {
        const found = items.find((it) => it.name === name);
        if (found) {
            return { item: found, fuelCount: Math.min(found.count, Math.max(1, Math.ceil(countToSmelt / cap))) };
        }
    }

    const planks = items.find((it) => it.name.endsWith('_planks'));
    if (planks) {
        return { item: planks, fuelCount: Math.min(planks.count, Math.max(1, Math.ceil(countToSmelt / 1.5))) };
    }

    const log = items.find((it) => it.name.endsWith('_log') || it.name.endsWith('_stem'));
    if (log) {
        return { item: log, fuelCount: Math.min(log.count, Math.max(1, Math.ceil(countToSmelt / 1.5))) };
    }

    const stick = items.find((it) => it.name === 'stick');
    if (stick) {
        return { item: stick, fuelCount: Math.min(stick.count, Math.max(1, Math.ceil(countToSmelt / 0.5))) };
    }
    return null;
}

function findSmeltInput(bot, rawName) {
    const cleaned = normalizeItemName(rawName);
    const items = bot.inventory.items();

    const direct = items.find((it) => it.name === cleaned);
    if (direct) return direct;

    const mappedInputs = SMELT_OUTPUT_TO_INPUTS[cleaned];
    if (mappedInputs) {
        for (const candidate of mappedInputs) {
            const found = items.find((it) => it.name === candidate);
            if (found) return found;
        }
    }

    return items.find((it) => it.name.includes(cleaned)) || null;
}

export async function smeltItem(
    bot,
    { itemName, fuelName = '', count = 1 } = {},
    { isAborted = () => false } = {}
) {
    if (!itemName) {
        return { ok: false, error: 'Thiếu tên vật phẩm cần nung (itemName).' };
    }

    const inputItem = findSmeltInput(bot, itemName);
    if (!inputItem) {
        const expected = SMELT_OUTPUT_TO_INPUTS[normalizeItemName(itemName)];
        const hint = expected ? ` (cần nguyên liệu: ${expected.join(' hoặc ')})` : '';
        return { ok: false, error: `Không tìm thấy nguyên liệu để nung "${itemName}" trong túi${hint}.` };
    }

    const amountToSmelt = Math.max(1, Math.min(Number(count) || 1, inputItem.count, 16));
    const fuelChoice = pickFuelItem(bot, fuelName, amountToSmelt);
    if (!fuelChoice) {
        return {
            ok: false,
            error: fuelName
                ? `Không có nhiên liệu "${fuelName}" trong túi đồ.`
                : 'Không có nhiên liệu (than, gỗ, ván gỗ...) trong túi đồ để nung lò.',
        };
    }

    const furnaceRes = await ensureNearbyBlock(bot, 'furnace', 24);
    if (!furnaceRes.ok) {
        return { ok: false, needsFurnace: true, error: furnaceRes.error };
    }

    const furnace = await bot.openFurnace(furnaceRes.block);
    const timeoutMs = amountToSmelt * 12_000 + 15_000;
    const deadline = Date.now() + timeoutMs;
    const usedFuels = [fuelChoice.item.name];
    let ranOutOfFuel = false;

    try {
        if (furnace.outputItem()) {
            await furnace.takeOutput();
        }
        await furnace.putFuel(fuelChoice.item.type, null, fuelChoice.fuelCount);
        await furnace.putInput(inputItem.type, null, amountToSmelt);

        const startedAt = Date.now();
        let lastActivityAt = startedAt;
        let lastOutputCount = 0;
        let lastProgress = furnace.progress ?? 0;

        while (Date.now() < deadline) {
            if (isAborted()) {
                if (furnace.outputItem()) await furnace.takeOutput();
                if (furnace.inputItem()) await furnace.takeInput();
                return { ok: false, stopped: true, error: 'Đã dừng nung lò theo yêu cầu.' };
            }

            const out = furnace.outputItem();
            const remainingInput = furnace.inputItem();
            const outCount = out?.count || 0;
            const curProgress = furnace.progress ?? 0;

            if (outCount !== lastOutputCount || curProgress !== lastProgress) {
                lastOutputCount = outCount;
                lastProgress = curProgress;
                lastActivityAt = Date.now();
            }

            if (out && outCount >= amountToSmelt) break;
            if (!remainingInput && out) break;
            if (!remainingInput && !out && Date.now() - startedAt > 2_000) break;

            // Lò tắt lửa khi vẫn còn nguyên liệu -> tự nạp thêm nhiên liệu khác trong túi hoặc thoát sớm
            const noFuelInSlot = !furnace.fuelItem();
            const fireOut = furnace.fuel === 0 || (furnace.fuel == null && Date.now() - lastActivityAt > 2_500);
            if (remainingInput && noFuelInSlot && fireOut && Date.now() - startedAt > 1_500) {
                const moreFuel = pickFuelItem(bot, '', remainingInput.count);
                if (moreFuel) {
                    try {
                        await furnace.putFuel(moreFuel.item.type, null, moreFuel.fuelCount);
                        if (!usedFuels.includes(moreFuel.item.name)) usedFuels.push(moreFuel.item.name);
                        lastActivityAt = Date.now();
                        await sleep(500);
                        continue;
                    } catch {}
                }
                if (Date.now() - lastActivityAt > 2_500) {
                    ranOutOfFuel = true;
                    break;
                }
            }

            await sleep(500);
        }

        const output = furnace.outputItem();
        const leftoverInput = furnace.inputItem();
        const resultName = output?.name || '';
        const resultCount = output?.count || 0;
        const leftoverCount = leftoverInput?.count || 0;

        if (output) await furnace.takeOutput();
        if (leftoverInput) await furnace.takeInput();

        if (ranOutOfFuel || resultCount < amountToSmelt) {
            const recoveredText = leftoverCount > 0 ? `, đã lấy lại ${leftoverCount} ${inputItem.name} về túi` : '';
            return {
                ok: false,
                needsFuel: ranOutOfFuel,
                input: inputItem.name,
                fuel: usedFuels.join(', '),
                output: resultName || null,
                count: resultCount,
                remaining: leftoverCount,
                error: ranOutOfFuel
                    ? `Hết nhiên liệu giữa chừng: mới nung được ${resultCount}/${amountToSmelt} ${resultName || itemName}${recoveredText}. Cần thêm than hoặc gỗ/ván để nung tiếp.`
                    : `Chưa nung đủ ${amountToSmelt} ${itemName} (mới được ${resultCount}${recoveredText}).`,
            };
        }

        return {
            ok: true,
            input: inputItem.name,
            fuel: usedFuels.join(', '),
            output: resultName,
            count: resultCount,
            message: `Đã nung xong ${resultCount} ${resultName} (từ ${inputItem.name} bằng ${usedFuels.join(', ')})!`,
        };
    } finally {
        try {
            furnace.close();
        } catch {}
    }
}
