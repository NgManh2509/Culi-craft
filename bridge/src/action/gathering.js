import pathfinderPkg from 'mineflayer-pathfinder';
import { Vec3 } from 'vec3';
import { FLOWERS, PROTECTED_BLOCK_PATTERN, gotoWithTimeout } from './movement.js';
import { pickupItems } from './survival.js';

const { goals } = pathfinderPkg;
const { GoalNear, GoalXZ } = goals;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const MAX_REACH = 4.5;

const isLogBlock = (block) =>
    Boolean(block) && (block.name.endsWith('_log') || block.name.endsWith('_stem'));

function buildBlockMatcher(rawName) {
    const keyword = String(rawName || '').trim().toLowerCase().replace(/^minecraft:/, '');
    if (['wood', 'log', 'logs', 'tree', 'go', 'gỗ'].includes(keyword)) {
        return isLogBlock;
    }
    if (['flower', 'flowers', 'hoa'].includes(keyword)) {
        return (block) => FLOWERS.has(block.name);
    }
    if (['stone', 'cobblestone', 'da', 'đá'].includes(keyword)) {
        return (block) => block.name === 'stone' || block.name === 'cobblestone';
    }
    if (['coal', 'coal_ore', 'than'].includes(keyword)) {
        return (block) => block.name === 'coal_ore' || block.name === 'deepslate_coal_ore';
    }
    if (['iron', 'iron_ore', 'sat', 'sắt'].includes(keyword)) {
        return (block) => block.name === 'iron_ore' || block.name === 'deepslate_iron_ore';
    }
    if (['copper', 'copper_ore', 'dong', 'đồng'].includes(keyword)) {
        return (block) => block.name === 'copper_ore' || block.name === 'deepslate_copper_ore';
    }
    if (['gold', 'gold_ore', 'vang', 'vàng'].includes(keyword)) {
        return (block) => block.name === 'gold_ore' || block.name === 'deepslate_gold_ore';
    }
    if (['diamond', 'diamond_ore', 'kim cuong', 'kim cương'].includes(keyword)) {
        return (block) => block.name === 'diamond_ore' || block.name === 'deepslate_diamond_ore';
    }
    return (block) => block.name === keyword || block.name.includes(keyword);
}

function countInventoryTotal(bot) {
    return bot.inventory.items().reduce((sum, item) => sum + item.count, 0);
}

function canReachBlock(bot, pos) {
    const eyeY = bot.entity.position.y + (bot.entity.eyeHeight || 1.62);
    const dx = pos.x + 0.5 - bot.entity.position.x;
    const dy = pos.y + 0.5 - eyeY;
    const dz = pos.z + 0.5 - bot.entity.position.z;
    return Math.hypot(dx, dy, dz) <= MAX_REACH;
}

async function moveToReachBlock(bot, targetPos, isAborted = () => false) {
    if (canReachBlock(bot, targetPos)) return { ok: true };

    if (targetPos.y > bot.entity.position.y + 2) {
        const res = await gotoWithTimeout(bot, new GoalXZ(targetPos.x, targetPos.z), 10_000);
        if (res.stopped || isAborted()) return { ok: false, stopped: true };
        if (canReachBlock(bot, targetPos)) return { ok: true };
    }

    const res = await gotoWithTimeout(bot, new GoalNear(targetPos.x, targetPos.y, targetPos.z, 3), 12_000);
    if (res.stopped || isAborted()) return { ok: false, stopped: true };
    if (canReachBlock(bot, targetPos)) return { ok: true };
    return { ok: false, error: 'Block nằm ngoài tầm với.' };
}

async function digWithTimeout(bot, block, timeoutMs = 10_000) {
    let timer;
    const timeoutPromise = new Promise((_, reject) => {
        timer = setTimeout(() => {
            try { bot.stopDigging(); } catch {}
            reject(new Error(`Đào ${block.name} quá thời gian (${timeoutMs}ms).`));
        }, timeoutMs);
    });

    try {
        await Promise.race([bot.dig(block, true), timeoutPromise]);
    } finally {
        clearTimeout(timer);
    }
}

function getObstructingBlock(bot, targetPos) {
    if (!bot.world?.raycast) return null;
    const eyePos = bot.entity.position.offset(0, bot.entity.eyeHeight || 1.62, 0);
    const targetCenter = targetPos.offset(0.5, 0.5, 0.5);
    const delta = targetCenter.minus(eyePos);
    const dist = delta.norm();
    if (dist <= 0.1) return null;

    const hit = bot.world.raycast(eyePos, delta.scaled(1 / dist), dist);
    if (!hit || !hit.position) return null;
    if (hit.position.equals(targetPos)) return null;
    return hit;
}

async function clearObstructions(bot, targetPos, isAborted = () => false, maxLayers = 3) {
    for (let i = 0; i < maxLayers; i++) {
        if (isAborted()) return { ok: false, stopped: true };
        const blocker = getObstructingBlock(bot, targetPos);
        if (!blocker) return { ok: true };

        if (blocker.diggable === false || PROTECTED_BLOCK_PATTERN.test(blocker.name)) {
            return { ok: false, error: `Bị chắn bởi block không thể phá (${blocker.name}).` };
        }

        const toolRes = await equipBestTool(bot, blocker);
        if (!toolRes.ok) {
            return { ok: false, error: `Không đủ công cụ phá block chắn "${blocker.name}".` };
        }
        try {
            await digWithTimeout(bot, blocker, 10_000);
        } catch (err) {
            return { ok: false, error: err?.message || String(err) };
        }
    }
    return getObstructingBlock(bot, targetPos)
        ? { ok: false, error: 'Block bị chắn quá nhiều lớp.' }
        : { ok: true };
}

async function equipBestTool(bot, block) {
    const bestTool = bot.pathfinder.bestHarvestTool(block);
    const toolId = bestTool ? bestTool.type : null;
    if (typeof block.canHarvest === 'function' && !block.canHarvest(toolId)) {
        return {
            ok: false,
            error: `Không có công cụ đủ cấp để đào "${block.name}" (cần chế tạo cúp/công cụ phù hợp trước).`,
        };
    }
    if (bestTool) {
        await bot.equip(bestTool, 'hand');
    }
    return { ok: true };
}

async function collectNearbyDrops(bot, originPos, isAborted = () => false) {
    await sleep(550);
    const hasNearbyDrop = Object.values(bot.entities).some(
        (e) =>
            e &&
            e.position &&
            (e.name === 'item' || e.name === 'item_stack') &&
            e.position.distanceTo(originPos) <= 8
    );
    if (!hasNearbyDrop || isAborted()) return;
    await pickupItems(bot, { radius: 9, timeoutMs: 7_000 }, { isAborted });
}

function findTreeCluster(bot, startPos, maxLogs = 48) {
    const visited = new Set();
    const queue = [startPos.floored ? startPos.floored() : new Vec3(Math.floor(startPos.x), Math.floor(startPos.y), Math.floor(startPos.z))];
    const logs = [];

    while (queue.length > 0 && logs.length < maxLogs) {
        const cur = queue.shift();
        const key = `${cur.x},${cur.y},${cur.z}`;
        if (visited.has(key)) continue;
        visited.add(key);

        const blk = bot.blockAt(cur);
        if (!isLogBlock(blk)) continue;
        logs.push(cur);

        for (let dx = -1; dx <= 1; dx++) {
            for (let dy = -1; dy <= 1; dy++) {
                for (let dz = -1; dz <= 1; dz++) {
                    if (dx === 0 && dy === 0 && dz === 0) continue;
                    const nxt = new Vec3(cur.x + dx, cur.y + dy, cur.z + dz);
                    const nKey = `${nxt.x},${nxt.y},${nxt.z}`;
                    if (!visited.has(nKey)) queue.push(nxt);
                }
            }
        }
    }

    const baseX = logs[0]?.x ?? startPos.x;
    const baseZ = logs[0]?.z ?? startPos.z;
    logs.sort((a, b) => {
        if (a.y !== b.y) return a.y - b.y;
        return Math.hypot(a.x - baseX, a.z - baseZ) - Math.hypot(b.x - baseX, b.z - baseZ);
    });
    return logs;
}

async function tryPillarStep(bot, placedPositions) {
    const scaffold = bot.inventory
        .items()
        .find((it) => ['dirt', 'cobblestone', 'netherrack'].includes(it.name) || it.name.endsWith('_log') || it.name.endsWith('_planks'));
    if (!scaffold) return false;

    const foot = bot.entity.position.floored();
    const below = bot.blockAt(foot.offset(0, -1, 0));
    const headClear = bot.blockAt(foot.offset(0, 2, 0));
    if (!below || below.name === 'air' || (headClear && headClear.boundingBox === 'block')) {
        return false;
    }

    try {
        await bot.equip(scaffold, 'hand');
        const startY = bot.entity.position.y;
        bot.setControlState('jump', true);
        const deadline = Date.now() + 700;
        while (Date.now() < deadline && bot.entity.position.y < startY + 1.05) {
            await sleep(40);
        }
        await bot.placeBlock(below, new Vec3(0, 1, 0));
        placedPositions.push(foot.clone());
        return true;
    } catch {
        return false;
    } finally {
        bot.setControlState('jump', false);
        await sleep(120);
    }
}

async function cleanupPillar(bot, placedPositions, isAborted) {
    for (const pos of [...placedPositions].reverse()) {
        if (isAborted()) break;
        const blk = bot.blockAt(pos);
        if (!blk || blk.name === 'air') continue;
        try {
            await equipBestTool(bot, blk);
            await digWithTimeout(bot, blk, 5_000);
        } catch {}
    }
}

export async function chopTree(
    bot,
    { count = 1, radius = 32, nearPlayer = '', timeoutMs = 80_000 } = {},
    { isAborted = () => false } = {}
) {
    const targetTrees = Math.max(1, Math.min(Number(count) || 1, 5));
    const maxDist = Math.max(8, Math.min(Number(radius) || 32, 48));
    const deadline = Date.now() + timeoutMs;

    const skippedLogs = new Set();
    let treesChopped = 0;
    let totalLogsMined = 0;
    let totalUnreachable = 0;

    while (treesChopped < targetTrees) {
        if (isAborted()) {
            return { ok: false, stopped: true, treesChopped, logsMined: totalLogsMined, error: 'Đã dừng chặt cây.' };
        }
        if (Date.now() > deadline) {
            return {
                ok: totalLogsMined > 0,
                treesChopped,
                logsMined: totalLogsMined,
                error: `Hết thời gian chặt cây (đã chặt ${totalLogsMined} khúc).`,
            };
        }

        const anchor = nearPlayer && bot.players[nearPlayer]?.entity
            ? bot.players[nearPlayer].entity.position
            : bot.entity.position;

        const seedPositions = bot.findBlocks({
            point: anchor,
            matching: (block) => {
                if (!isLogBlock(block)) return false;
                if (block.position && skippedLogs.has(`${block.position.x},${block.position.y},${block.position.z}`)) {
                    return false;
                }
                return true;
            },
            maxDistance: maxDist,
            count: 10,
        }).filter((p) => !skippedLogs.has(`${p.x},${p.y},${p.z}`));

        if (seedPositions.length === 0) {
            if (totalLogsMined > 0) break;
            return { ok: false, error: `Không tìm thấy cây gỗ nào trong bán kính ${maxDist} block.` };
        }

        const cluster = findTreeCluster(bot, seedPositions[0]);
        if (cluster.length === 0) {
            skippedLogs.add(`${seedPositions[0].x},${seedPositions[0].y},${seedPositions[0].z}`);
            continue;
        }

        const placedPillar = [];
        let minedInTree = 0;
        let unreachableInTree = 0;
        const treeBase = cluster[0];

        try {
            for (const logPos of cluster) {
                if (isAborted()) {
                    return { ok: false, stopped: true, treesChopped, logsMined: totalLogsMined, error: 'Đã dừng chặt cây.' };
                }
                if (Date.now() > deadline) break;

                let blk = bot.blockAt(logPos);
                if (!isLogBlock(blk)) continue;

                let reachRes = await moveToReachBlock(bot, logPos, isAborted);
                if (reachRes.stopped || isAborted()) {
                    return { ok: false, stopped: true, treesChopped, logsMined: totalLogsMined, error: 'Đã dừng chặt cây.' };
                }

                // Cây cao > 6 block: tự bắc tối đa 4 block dưới chân để chặt tới ngọn
                while (!canReachBlock(bot, logPos) && placedPillar.length < 4 && !isAborted()) {
                    const horiz = Math.hypot(logPos.x + 0.5 - bot.entity.position.x, logPos.z + 0.5 - bot.entity.position.z);
                    if (horiz > 2.2) {
                        await gotoWithTimeout(bot, new GoalXZ(logPos.x, logPos.z), 6_000);
                    }
                    if (canReachBlock(bot, logPos)) break;
                    const pillared = await tryPillarStep(bot, placedPillar);
                    if (!pillared) break;
                }

                if (!canReachBlock(bot, logPos)) {
                    unreachableInTree += 1;
                    skippedLogs.add(`${logPos.x},${logPos.y},${logPos.z}`);
                    continue;
                }

                const clearRes = await clearObstructions(bot, logPos, isAborted);
                if (clearRes.stopped || isAborted()) {
                    return { ok: false, stopped: true, treesChopped, logsMined: totalLogsMined, error: 'Đã dừng chặt cây.' };
                }
                if (!clearRes.ok) {
                    unreachableInTree += 1;
                    skippedLogs.add(`${logPos.x},${logPos.y},${logPos.z}`);
                    continue;
                }

                blk = bot.blockAt(logPos);
                if (!isLogBlock(blk)) continue;

                const toolRes = await equipBestTool(bot, blk);
                if (!toolRes.ok) return { ok: false, logsMined: totalLogsMined, error: toolRes.error };

                try {
                    await digWithTimeout(bot, blk, 10_000);
                    minedInTree += 1;
                    totalLogsMined += 1;
                } catch {
                    skippedLogs.add(`${logPos.x},${logPos.y},${logPos.z}`);
                }
            }
        } finally {
            if (placedPillar.length > 0) {
                await cleanupPillar(bot, placedPillar, isAborted);
            }
        }

        if (minedInTree > 0) {
            treesChopped += 1;
            totalUnreachable += unreachableInTree;
            await collectNearbyDrops(bot, treeBase, isAborted);
        } else {
            for (const p of cluster) skippedLogs.add(`${p.x},${p.y},${p.z}`);
        }
    }

    const note = totalUnreachable > 0
        ? ` (còn ${totalUnreachable} khúc trên ngọn quá cao ngoài tầm với)`
        : '';
    return {
        ok: totalLogsMined > 0,
        treesChopped,
        logsMined: totalLogsMined,
        unreachableLogs: totalUnreachable,
        message: `Đã chặt xong ${treesChopped} cây (${totalLogsMined} khúc gỗ)${note}!`,
    };
}

export async function collectBlock(
    bot,
    { blockName, count = 1, radius = 32, timeoutMs = 75_000 } = {},
    { isAborted = () => false } = {}
) {
    const cleaned = String(blockName || '').trim();
    if (!cleaned) {
        return { ok: false, error: 'Thiếu tên block cần thu thập (blockName).' };
    }

    const targetCount = Math.max(1, Math.min(Number(count) || 1, 32));
    const maxDist = Math.max(8, Math.min(Number(radius) || 32, 48));
    const matcher = buildBlockMatcher(cleaned);

    const skipped = new Set();
    const deadline = Date.now() + timeoutMs;
    const startTotal = countInventoryTotal(bot);
    let minedCount = 0;

    while (minedCount < targetCount) {
        if (isAborted()) {
            return { ok: false, stopped: true, mined: minedCount, error: 'Đã dừng thu thập theo yêu cầu.' };
        }
        if (Date.now() > deadline) {
            return {
                ok: minedCount > 0,
                mined: minedCount,
                requested: targetCount,
                error: `Hết thời gian thu thập (mới đào được ${minedCount}/${targetCount}).`,
            };
        }

        const positions = bot.findBlocks({
            matching: (block) => {
                if (!block || block.name === 'air' || block.name === 'cave_air') return false;
                if (block.position && skipped.has(`${block.position.x},${block.position.y},${block.position.z}`)) {
                    return false;
                }
                return matcher(block);
            },
            maxDistance: maxDist,
            count: 20,
        }).filter((pos) => !skipped.has(`${pos.x},${pos.y},${pos.z}`));

        if (positions.length === 0) {
            if (minedCount > 0) {
                return {
                    ok: true,
                    partial: true,
                    mined: minedCount,
                    requested: targetCount,
                    message: `Đã thu thập được ${minedCount}/${targetCount} ${cleaned} (không còn block nào gần đây).`,
                };
            }
            return {
                ok: false,
                mined: 0,
                error: `Không tìm thấy block "${cleaned}" nào trong bán kính ${maxDist} block.`,
            };
        }

        const visiblePos = positions.find((p) => !getObstructingBlock(bot, p));
        const targetPos = visiblePos || positions[0];
        const posKey = `${targetPos.x},${targetPos.y},${targetPos.z}`;
        const block = bot.blockAt(targetPos);
        if (!block) {
            skipped.add(posKey);
            continue;
        }

        const toolRes = await equipBestTool(bot, block);
        if (!toolRes.ok) {
            return { ok: false, mined: minedCount, error: toolRes.error };
        }

        const moveRes = await moveToReachBlock(bot, targetPos, isAborted);
        if (moveRes.stopped || isAborted()) {
            return { ok: false, stopped: true, mined: minedCount, error: 'Đã dừng thu thập.' };
        }
        if (!moveRes.ok) {
            skipped.add(posKey);
            continue;
        }

        const clearRes = await clearObstructions(bot, targetPos, isAborted);
        if (clearRes.stopped || isAborted()) {
            return { ok: false, stopped: true, mined: minedCount, error: 'Đã dừng thu thập.' };
        }
        if (!clearRes.ok) {
            skipped.add(posKey);
            continue;
        }

        const freshBlock = bot.blockAt(targetPos);
        if (!freshBlock || freshBlock.name === 'air') {
            skipped.add(posKey);
            continue;
        }

        const reEquip = await equipBestTool(bot, freshBlock);
        if (!reEquip.ok) {
            return { ok: false, mined: minedCount, error: reEquip.error };
        }

        try {
            await digWithTimeout(bot, freshBlock, 10_000);
            minedCount += 1;
            await collectNearbyDrops(bot, targetPos, isAborted);
        } catch (err) {
            console.warn(`[Gathering] Bỏ qua block kẹt tại (${posKey}): ${err.message}`);
            skipped.add(posKey);
        }
    }

    const pickedUpDelta = Math.max(0, countInventoryTotal(bot) - startTotal);
    return {
        ok: true,
        mined: minedCount,
        pickedUpApprox: pickedUpDelta,
        message: `Đã thu thập xong ${minedCount} block "${cleaned}"!`,
    };
}
