export function getWorldState(bot) {
    const pos = bot.entity.position;
    const timeOfDay = bot.time?.timeOfDay ?? 0;

    const inventoryMap = new Map();
    for (const item of bot.inventory.items()) {
        inventoryMap.set(item.name, (inventoryMap.get(item.name) || 0) + item.count);
    }
    const inventory = Array.from(inventoryMap, ([name, count]) => ({ name, count }));

    const slotItemName = (idx) => bot.inventory?.slots?.[idx]?.name || null;
    const equipment = {
        head: slotItemName(5),
        torso: slotItemName(6),
        legs: slotItemName(7),
        feet: slotItemName(8),
        offHand: slotItemName(45),
    };

    const nearbyPlayers = Object.values(bot.players)
        .filter((p) => p.username !== bot.username && p.entity)
        .map((p) => ({
            username: p.username,
            distance: Number(p.entity.position.distanceTo(pos).toFixed(1)),
            position: {
                x: Math.round(p.entity.position.x),
                y: Math.round(p.entity.position.y),
                z: Math.round(p.entity.position.z),
            },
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

    const nearbyEntities = Object.values(bot.entities).filter((e) => {
        if (!e || e === bot.entity || !e.position) return false
        if (e.type === 'player') return false
        const isLiving = LIVING_TYPES.has(e.type) || /mob/i.test(e.kind || '')
        return isLiving && e.position.distanceTo(pos) <= 24
    }).map((e) => ({
        name: e.name || 'unknown',
        type: e.type || 'unknown',
        kind: e.kind || '',
        distance: Number(e.position.distanceTo(pos).toFixed(1)),
        position: {
            x: Math.round(e.position.x),
            y: Math.round(e.position.y),
            z: Math.round(e.position.z),
        },
    }))
        .sort((a, b) => a.distance - b.distance)
        .slice(0, 20);

    const nearbyItems = Object.values(bot.entities)
        .filter((e) => {
            if (!e || !e.position) return false;
            const isItem = e.name === 'item' || e.name === 'item_stack';
            return isItem && e.position.distanceTo(pos) <= 16;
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
                // Metadata item chưa kịp đồng bộ ở tick đầu -> giữ mặc định 'dropped_item'
            }
            return {
                name: itemName,
                count,
                distance: Number(e.position.distanceTo(pos).toFixed(1)),
                position: {
                    x: Math.round(e.position.x),
                    y: Math.round(e.position.y),
                    z: Math.round(e.position.z),
                },
            };
        })
        .sort((a, b) => a.distance - b.distance)
        .slice(0, 15);

    const nearbyBlocks = {};
    const notablePositions = bot.findBlocks({
        matching: (block) =>
            Boolean(block) && /log|ore|crafting_table|furnace|chest|bed/.test(block.name),
        maxDistance: 16,
        count: 64,
    });
    for (const blockPos of notablePositions) {
        const name = bot.blockAt(blockPos)?.name;
        if (name) {
            nearbyBlocks[name] = (nearbyBlocks[name] || 0) + 1;
        }
    }
    return {
        username: bot.username,
        mcVersion: bot.version,
        health: Math.round(bot.health ?? 0),
        food: Math.round(bot.food ?? 0),
        position: {
            x: Number(pos.x.toFixed(1)),
            y: Number(pos.y.toFixed(1)),
            z: Number(pos.z.toFixed(1)),
        },
        time: {
            timeOfDay,
            isDay: timeOfDay < 12542 || timeOfDay > 23460,
        },
        heldItem: bot.heldItem
            ? { name: bot.heldItem.name, count: bot.heldItem.count }
            : null,
        equipment,
        inventory,
        nearbyPlayers,
        nearbyBlocks,
        nearbyEntities,
        nearbyItems,
    };
}