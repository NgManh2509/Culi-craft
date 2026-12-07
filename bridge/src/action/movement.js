import pathfinderPkg from 'mineflayer-pathfinder';

const { pathfinder, Movements, goals } = pathfinderPkg;
const { GoalNear, GoalBlock, GoalXZ } = goals;

export { pathfinder };

export function configureMovements(bot) {
    const movements = new Movements(bot);
    movements.canOpenDoors = true;
    movements.canDig = false;
    movements.allow1by1towers = false;
    bot.pathfinder.setMovements(movements);
    return movements;
}

export function stopMovements(bot) {
    if (!bot?.pathfinder) {
        return {
            ok: false,
            error: 'Pathfinder is not ready'
        }
    }
    bot.pathfinder.setGoal(null)
    bot.clearControlStates()
    return {
        ok: true,
        message: 'Stopped all movements'
    }
}

async function gotoWithTimeout(bot, goal, timeoutMs) {
    let timeOut = false;
    const timer = setTimeout(() => {
        timeOut = true;
        bot.pathfinder.setGoal(null)
    }, timeoutMs)
    try {
        await bot.pathfinder.goto(goal)
        return {
            ok: true
        }
    }
    catch (err) {
        if (timeOut) {
            return { ok: false, error: `Hết thời gian di chuyển (${timeoutMs}ms).` };
        }
        if (err?.name === 'GoalChanged' || err?.name === 'PathStopped') {
            return { ok: false, stopped: true, error: 'Đã dừng di chuyển theo yêu cầu.' };
        }
        return { ok: false, error: err?.message || String(err) };
    } finally {
        clearTimeout(timer)
    }
}

export async function goToPosition(bot, { x, y, z, range = 1, timeoutMs = 20_000 } = {}) {
    if ([x, y, z].some((v) => typeof v !== 'number' || Number.isNaN(v))) {
        return { ok: false, error: 'Tọa độ x, y, z phải là số hợp lệ.' };
    }
    const goal = range <= 0 ? new GoalBlock(x, y, z) : new GoalNear(x, y, z, range);
    const res = await gotoWithTimeout(bot, goal, timeoutMs);
    const pos = bot.entity.position;
    return {
        ...res,
        position: { x: Math.round(pos.x), y: Math.round(pos.y), z: Math.round(pos.z) },
    };
}

export async function goToPlayer(bot, { playerName, range = 2, timeoutMs = 25_000 } = {}) {
    const player = bot.players[playerName];
    if (!player?.entity) {
        return { ok: false, error: `Không thấy người chơi "${playerName}" ở gần.` };
    }
    const { x, y, z } = player.entity.position;
    const res = await gotoWithTimeout(bot, new GoalNear(x, y, z, range), timeoutMs);
    return { ...res, target: playerName };
}

export async function explore(bot, { distance = 16, timeoutMs = 20_000 } = {}) {
    const angle = Math.random() * Math.PI * 2;
    const targetX = Math.round(bot.entity.position.x + Math.cos(angle) * distance);
    const targetZ = Math.round(bot.entity.position.z + Math.sin(angle) * distance);
    const res = await gotoWithTimeout(bot, new GoalXZ(targetX, targetZ), timeoutMs);
    return { ...res, target: { x: targetX, z: targetZ } };
}

export function scanNearby(bot, { target = '', radius = 24 } = {}) {
    const keyword = String(target).trim().toLowerCase();
    const maxDist = Math.min(Math.max(Number(radius) || 24, 4), 48);

    const positions = bot.findBlocks({
        matching: (block) => {
            if (!block || block.name === 'air' || block.name === 'cave_air') return false;
            if (!keyword) {
                return /log|ore|crafting_table|furnace|chest|water/.test(block.name);
            }
            if (keyword === 'wood' || keyword === 'log') {
                return block.name.endsWith('_log');
            }
            return block.name.includes(keyword);
        },
        maxDistance: maxDist,
        count: 20,
    });

    const blocks = positions.map((pos) => {
        const block = bot.blockAt(pos);
        return {
            name: block?.name ?? 'unknown',
            x: pos.x,
            y: pos.y,
            z: pos.z,
            distance: Number(pos.distanceTo(bot.entity.position).toFixed(1)),
        };
    });

    const players = Object.values(bot.players)
        .filter((p) => p.username !== bot.username && p.entity)
        .map((p) => ({
            username: p.username,
            x: Math.round(p.entity.position.x),
            y: Math.round(p.entity.position.y),
            z: Math.round(p.entity.position.z),
            distance: Number(p.entity.position.distanceTo(bot.entity.position).toFixed(1)),
        }));

    return { ok: true, radius: maxDist, blocks, players };
}