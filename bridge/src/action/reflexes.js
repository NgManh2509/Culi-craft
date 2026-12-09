//hành động kiểu đói thì ăn, 
import { eatFood } from './survival.js';

export function attachReflexes(bot, { isBusy = () => false, minFood = 16 } = {}) {
    let isEating = false;
    let lastAttemptAt = 0;

    async function checkAndEat() {
        if (isEating || isBusy()) return;
        if ((bot.food ?? 20) >= minFood) return;

        const now = Date.now();
        if (now - lastAttemptAt < 10_000) return;
        lastAttemptAt = now;

        isEating = true;
        try {
            const res = await eatFood(bot);
            if (res.ok && !res.skipped) {
                console.log(`[Reflex] Tự ăn khi đói: ${res.message}`);
            }
        } catch (err) {
            console.warn(`[Reflex] Lỗi tự ăn: ${err.message}`);
        } finally {
            isEating = false;
        }
    }

    bot.on('health', () => {
        checkAndEat();
    });
}