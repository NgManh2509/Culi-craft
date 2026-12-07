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
            error: 'Pathfinder is not ready',
        };
    }
    bot.pathfinder.setGoal(null);
    bot.clearControlStates();
    return {
        ok: true,
        message: 'Stopped all movements',
    };
}

async function gotoWithTimeout(bot, goal, timeoutMs = 20_000) {
    let timedOut = false;
    const timer = setTimeout(() => {
        timedOut = true;
        bot.pathfinder.setGoal(null);
    }, timeoutMs);

    try {
        await bot.pathfinder.goto(goal);
        const pos = bot.entity.position.floored();
        const reached =
            typeof goal.isEnd !== 'function' ||
            goal.isEnd(pos) ||
            goal.isEnd(bot.entity.position.offset(0, 0.5, 0).floored());
        if (!reached) {
            return {
                ok: false,
                error: 'Không tìm thấy đường đi tới mục tiêu.',
            };
        }
        return { ok: true };
    } catch (err) {
        if (timedOut) {
            return { ok: false, error: `Hết thời gian di chuyển (${timeoutMs}ms).` };
        }
        if (err?.name === 'GoalChanged' || err?.name === 'PathStopped') {
            return { ok: false, stopped: true, error: 'Đã dừng di chuyển theo yêu cầu.' };
        }
        return { ok: false, error: err?.message || String(err) };
    } finally {
        clearTimeout(timer);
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

async function tryTeleportToPlayer(bot, playerName, timeoutMs = 1500) {
    const startPos = bot.entity.position.clone();

    return new Promise((resolve) => {
        let done = false;

        const hasArrived = () => {
            const movedFar = bot.entity.position.distanceTo(startPos) > 2;
            const targetEntity = bot.players[playerName]?.entity;
            const nearTarget = Boolean(
                targetEntity && bot.entity.position.distanceTo(targetEntity.position) <= 4
            );
            return movedFar || nearTarget;
        };

        const finish = (teleported) => {
            if (done) return;
            done = true;
            bot.removeListener('forcedMove', onForcedMove);
            clearTimeout(timer);
            resolve(teleported);
        };

        const onForcedMove = () => {
            setTimeout(() => finish(hasArrived()), 100);
        };

        const timer = setTimeout(() => finish(hasArrived()), timeoutMs);

        bot.on('forcedMove', onForcedMove);
        bot.pathfinder.setGoal(null);
        bot.chat(`/tp ${bot.username} ${playerName}`);
    });
}

export async function goToPlayer(
    bot,
    { playerName, range = 2, timeoutMs = 25_000, allowTp = true, tpDistance = 40 } = {}
) {
    const player = bot.players[playerName];
    if (!player) {
        return { ok: false, error: `Không tìm thấy người chơi "${playerName}" trong server.` };
    }

    const distance = player.entity
        ? Number(bot.entity.position.distanceTo(player.entity.position).toFixed(1))
        : null;

    const isTooFar = !player.entity || distance > tpDistance;
    if (allowTp && isTooFar) {
        const tpNotice = distance !== null
            ? `${playerName} ở khá xa (${distance} block), đang thử /tp cho nhanh...`
            : `${playerName} ở ngoài tầm nhìn, đang thử /tp đến...`;
        console.log(`[Action] ${tpNotice}`);
        bot.chat(tpNotice);

        const teleported = await tryTeleportToPlayer(bot, playerName);
        if (teleported) {
            const pos = bot.entity.position;
            const currentPos = { x: Math.round(pos.x), y: Math.round(pos.y), z: Math.round(pos.z) };
            const arrivedMsg = `Đã dịch chuyển đến chỗ ${playerName} tại (${currentPos.x}, ${currentPos.y}, ${currentPos.z})!`;
            console.log(`[Action] ${arrivedMsg}`);
            bot.chat(arrivedMsg);
            return {
                ok: true,
                teleported: true,
                target: playerName,
                position: currentPos,
                message: arrivedMsg,
            };
        }

        if (!player.entity) {
            const noTpMsg = `Không thể /tp đến ${playerName} (hãy bật Allow Cheats hoặc cấp quyền OP cho bot).`;
            console.log(`[Action] ${noTpMsg}`);
            bot.chat(noTpMsg);
            return { ok: false, target: playerName, error: noTpMsg };
        }

        console.log('[Action] /tp không khả dụng, chuyển sang đi bộ bằng pathfinder...');
    }

    if (!player.entity) {
        return { ok: false, error: `Không thấy người chơi "${playerName}" ở gần.` };
    }

    const { x, y, z } = player.entity.position;
    const targetPos = { x: Math.round(x), y: Math.round(y), z: Math.round(z) };

    const movingMsg = `Đang đến chỗ ${playerName} tại (${targetPos.x}, ${targetPos.y}, ${targetPos.z})...`;
    console.log(`[Action] ${movingMsg}`);
    bot.chat(movingMsg);

    const res = await gotoWithTimeout(bot, new GoalNear(x, y, z, range), timeoutMs);

    if (res.ok) {
        const arrivedMsg = `Đã đến chỗ ${playerName}!`;
        console.log(`[Action] ${arrivedMsg}`);
        bot.chat(arrivedMsg);
        return { ...res, target: playerName, targetPosition: targetPos, message: arrivedMsg };
    }

    const failMsg = res.stopped
        ? `Đã dừng đi tới ${playerName}.`
        : `Không thể đến chỗ ${playerName}: ${res.error}`;
    console.log(`[Action] ${failMsg}`);
    bot.chat(failMsg);

    return { ...res, target: playerName, targetPosition: targetPos, message: failMsg };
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