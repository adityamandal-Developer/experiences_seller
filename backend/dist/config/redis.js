import { Redis } from "ioredis";
import { redisConnection } from "./env.js";
export function createRedis() {
    return new Redis(redisConnection);
}
