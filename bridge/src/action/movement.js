import pathfinderPkg from 'mineflayer-pathfinder';

const { pathfinder, Movements, goals } = pathfinderPkg;
const { Goal, GoalNear, GoalBlock, GoalXZ } = goals;

export { pathfinder };

class GoalNearSameLevel extends Goal {
    constructor(x, y, z, range, maxDy = 1) {
        super();
        this.x = Math.floor(x);
        this.y = Math.floor(y);
        this.z = Math.floor(z);
        this.rangeSq = range * range;
        this.maxDy = maxDy;
    }

    heuristic(node) {
        const dx = Math.abs(this.x - node.x);
        const dy = Math.abs(this.y - node.y);
        const dz = Math.abs(this.z - node.z);
        return Math.abs(dx - dz) + Math.min(dx, dz) * Math.SQRT2 + dy;
    }

    isEnd(node) {
        const dx = this.x - node.x;
        const dy = this.y - node.y;
        const dz = this.z - node.z;
        return dx * dx + dz * dz <= this.rangeSq && Math.abs(dy) <= this.maxDy;
    }
}

export const FLOWERS = new Set([
    'dandelion',
    'poppy',
    'blue_orchid',
    'allium',
    'azure_bluet',
    'red_tulip',
    'orange_tulip',
    'white_tulip',
    'pink_tulip',
    'oxeye_daisy',
    'cornflower',
    'lily_of_the_valley',
    'wither_rose',
    'torchflower',
    'sunflower',
    'lilac',
    'rose_bush',
    'peony',
    'pitcher_plant',
    'pink_petals',
    'spore_blossom',
    'flowering_azalea',
    'flowering_azalea_leaves',
    'chorus_flower',
]);

const SCAFFOLD_NAMES = [
    'dirt',
    'coarse_dirt',
    'rooted_dirt',
    'grass_block',
    'cobblestone',
    'cobbled_deepslate',
    'stone',
    'deepslate',
    'netherrack',
    'andesite',
    'diorite',
    'granite',
    'tuff',
    'sandstone',
    'red_sandstone',
    'mud',
    'clay',
    'moss_block',
    'calcite',
    'basalt',
    'blackstone',
    'end_stone',
    'oak_planks',
    'spruce_planks',
    'birch_planks',
    'jungle_planks',
    'acacia_planks',
    'dark_oak_planks',
    'mangrove_planks',
    'cherry_planks',
    'bamboo_planks',
    'oak_log',
    'spruce_log',
    'birch_log',
    'jungle_log',
    'acacia_log',
    'dark_oak_log',
    'mangrove_log',
    'cherry_log',
];

export const PROTECTED_BLOCK_PATTERN =
    /chest|furnace|smoker|crafting_table|bed|door|trapdoor|fence|gate|glass|pane|planks|stairs|slab|torch|lantern|bookshelf|anvil|enchanting|brewing|spawner|shulker|banner|sign/;

export function createMovements(bot, { allowDig = false, allowTower = true } = {}) {
    const movements = new Movements(bot);
    movements.canOpenDoors = true;
    movements.canDig = allowDig;
    movements.allow1by1towers = allowTower;
    movements.placeCost = 6;
    movements.digCost = 10;

    movements.scafoldingBlocks = [];
    for (const name of SCAFFOLD_NAMES) {
        const item = bot.registry?.itemsByName?.[name];
        if (item) movements.scafoldingBlocks.push(item.id);
    }

    for (const block of bot.registry?.blocksArray || []) {
        if (PROTECTED_BLOCK_PATTERN.test(block.name)) {
            movements.blocksCantBreak.add(block.id);
        }
    }

    return movements;
}

export function configureMovements(bot) {
    const movements = createMovements(bot, { allowDig: false, allowTower: false });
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

async function runGotoOnce(bot, goal, timeoutMs) {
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
            return { ok: false, noPath: true, error: 'Không tìm thấy đường đi tới mục tiêu.' };
        }
        return { ok: true };
    } catch (err) {
        if (timedOut) {
            return { ok: false, error: `Hết thời gian di chuyển (${timeoutMs}ms).` };
        }
        if (err?.name === 'GoalChanged' || err?.name === 'PathStopped') {
            return { ok: false, stopped: true, error: 'Đã dừng di chuyển theo yêu cầu.' };
        }
        const msg = err?.message || String(err);
        const noPath = err?.name === 'NoPath' || err?.name === 'Timeout' || /no path|cannot reach/i.test(msg);
        return { ok: false, noPath, error: msg };
    } finally {
        clearTimeout(timer);
    }
}

export async function gotoWithTimeout(bot, goal, timeoutMs = 20_000, { allowDigFallback = true } = {}) {
    const first = await runGotoOnce(bot, goal, timeoutMs);
    if (first.ok || first.stopped || !allowDigFallback || !first.noPath) {
        return first;
    }

    const towerMovements = createMovements(bot, { allowDig: false, allowTower: true });
    if (towerMovements.countScaffoldingItems() > 0) {
        console.log('[Movement] Bị kẹt đường, bật tạm chế độ đặt block thoát hố...');
        bot.pathfinder.setMovements(towerMovements);
        try {
            const towerRes = await runGotoOnce(bot, goal, timeoutMs);
            if (towerRes.ok || towerRes.stopped || !towerRes.noPath) {
                return towerRes;
            }
        } finally {
            configureMovements(bot);
        }
    }

    console.log('[Movement] Vẫn bị kẹt đường, bật tạm chế độ đào bậc thang thoát hố...');
    bot.pathfinder.setMovements(createMovements(bot, { allowDig: true, allowTower: true }));
    try {
        return await runGotoOnce(bot, goal, timeoutMs);
    } finally {
        configureMovements(bot);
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

    const botY = Math.floor(bot.entity.position.y);
    const maxDy = Math.abs(Math.floor(y) - botY) >= 2 ? 0 : 1;
    const res = await gotoWithTimeout(bot, new GoalNearSameLevel(x, y, z, range, maxDy), timeoutMs);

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
    const keyword = String(target).trim().toLowerCase().replace(/^minecraft:/, '');
    const maxDist = Math.min(Math.max(Number(radius) || 24, 4), 48);

    const positions = bot.findBlocks({
        matching: (block) => {
            if (!block || block.name === 'air' || block.name === 'cave_air') return false;
            if (!keyword) {
                return /log|ore|crafting_table|furnace|chest|water/.test(block.name);
            }
            if (['wood', 'log', 'logs', 'tree', 'trees', 'go', 'gỗ', 'cay', 'cây'].includes(keyword)) {
                return (
                    block.name.endsWith('_log') ||
                    block.name.endsWith('_wood') ||
                    block.name.endsWith('_stem')
                );
            }
            if (['flower', 'flowers', 'hoa'].includes(keyword)) {
                return FLOWERS.has(block.name);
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

    const LIVING_TYPES = new Set([
        'hostile',
        'mob',
        'animal',
        'passive',
        'water_creature',
        'ambient',
        'npc',
    ]);

    const entities = Object.values(bot.entities)
        .filter((e) => {
            if (!e || e === bot.entity || !e.position || e.type === 'player') return false;
            const dist = e.position.distanceTo(bot.entity.position);
            if (dist > maxDist) return false;

            const name = String(e.name || '').toLowerCase();
            const display = String(e.displayName || '').toLowerCase();
            const kind = String(e.kind || '').toLowerCase();
            const isLiving = LIVING_TYPES.has(e.type) || kind.includes('mob');

            if (!keyword) return isLiving;
            if (['hostile', 'monster', 'enemy', 'quai', 'quái'].includes(keyword)) {
                return e.type === 'hostile' || kind.includes('hostile');
            }
            if (['mob', 'mobs'].includes(keyword)) return isLiving;
            if (['animal', 'passive'].includes(keyword)) {
                return e.type === 'animal' || e.type === 'passive' || kind.includes('passive');
            }
            return name.includes(keyword) || display.includes(keyword);
        })
        .map((e) => ({
            name: e.name || 'unknown',
            type: e.type || 'unknown',
            kind: e.kind || '',
            x: Math.round(e.position.x),
            y: Math.round(e.position.y),
            z: Math.round(e.position.z),
            distance: Number(e.position.distanceTo(bot.entity.position).toFixed(1)),
        }))
        .sort((a, b) => a.distance - b.distance)
        .slice(0, 20);

    const items = Object.values(bot.entities)
        .filter((e) => {
            if (!e || !e.position) return false;
            const isItem = e.name === 'item' || e.name === 'item_stack';
            return isItem && e.position.distanceTo(bot.entity.position) <= maxDist;
        })
        .map((e) => {
            let itemName = 'dropped_item';
            let count = 1;
            try {
                const dropped = typeof e.getDroppedItem === 'function' ? e.getDroppedItem() : null;
                if (dropped?.name) {
                    itemName = dropped.name;
                    count = dropped.count || 1;
                }
            } catch {
                // Bỏ qua nếu metadata chưa đồng bộ
            }
            return {
                name: itemName,
                count,
                x: Math.round(e.position.x),
                y: Math.round(e.position.y),
                z: Math.round(e.position.z),
                distance: Number(e.position.distanceTo(bot.entity.position).toFixed(1)),
            };
        })
        .filter((it) => {
            if (!keyword || ['item', 'items', 'drop', 'drops', 'do roi', 'đồ rơi'].includes(keyword)) {
                return true;
            }
            if (['flower', 'flowers', 'hoa'].includes(keyword)) {
                return FLOWERS.has(it.name.toLowerCase());
            }
            return it.name.toLowerCase().includes(keyword);
        })
        .sort((a, b) => a.distance - b.distance)
        .slice(0, 15);

    return { ok: true, radius: maxDist, blocks, players, entities, items };
}