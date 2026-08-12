const limits = {
    search: { windowSeconds: 1, max: 50 },
    select: { windowSeconds: 1, max: 20 },
    init: { windowSeconds: 1, max: 20 },
    confirm: { windowSeconds: 1, max: 10 },
    status: { windowSeconds: 1, max: 30 }
};
export async function checkRateLimit(redis, action, bapId) {
    const limit = limits[action];
    const key = `ratelimit:${action}_${bapId}`;
    const count = await redis.incr(key);
    if (count === 1) {
        await redis.expire(key, limit.windowSeconds);
    }
    return count <= limit.max;
}
