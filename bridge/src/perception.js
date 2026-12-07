export function getWorldState(bot) {
    const pos = bot.entity.position;
    const timeOfDay = bot.time?.timeOfDay ?? 0;

    const inventoryMap = new Map();
    for (const item of bot.inventory.items()) {
        inventoryMap.set(item.name, (inventoryMap.get(item.name) || 0) + item.count);
    }
    const inventory = Array.from(inventoryMap, ([name, count]) => ({ name, count }));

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
        inventory,
        nearbyPlayers,
        nearbyBlocks,
    };
}