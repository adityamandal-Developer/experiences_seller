import { env } from "../config/env.js";
import { parseIsoDurationMs } from "../utils/iso8601.js";
export async function acquireRequestLock(redis, context) {
    const ttlSeconds = Math.ceil(parseIsoDurationMs(context.ttl, env.REQUEST_TTL_SECONDS) / 1000);
    const key = `req:${context.transaction_id}_${context.message_id}`;
    const result = await redis.set(key, "1", "EX", ttlSeconds, "NX");
    return result === "OK";
}
