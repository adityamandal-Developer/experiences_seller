import { createHash } from "node:crypto";
import { env } from "../config/env.js";
import { createRedis } from "../config/redis.js";
const redis = createRedis();
export async function cachedSearch(intent, load) {
    const key = `search:${createHash("sha256").update(JSON.stringify(intent)).digest("hex")}`;
    const cached = await redis.get(key);
    if (cached)
        return JSON.parse(cached);
    const result = await load();
    await redis.set(key, JSON.stringify(result), "EX", env.SEARCH_CACHE_TTL_SECONDS);
    return result;
}
