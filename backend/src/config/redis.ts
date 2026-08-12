import { Redis } from "ioredis";
import { redisConnection } from "./env.js";

export function createRedis(): Redis {
  return new Redis(redisConnection);
}
