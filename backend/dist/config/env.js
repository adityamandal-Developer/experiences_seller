import { z } from "zod";
const EnvSchema = z.object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().positive().default(3000),
    MONGO_URI: z.string().min(1).default("mongodb://127.0.0.1:27017/seller_bpp"),
    REDIS_HOST: z.string().min(1).default("127.0.0.1"),
    REDIS_PORT: z.coerce.number().int().positive().default(6379),
    REDIS_PASSWORD: z.string().optional(),
    BPP_ID: z.string().min(1).default("api.unreserved-entry-pass.com"),
    BPP_URI: z.string().url().default("https://api.unreserved-entry-pass.com/beckn/"),
    DOMAIN: z.string().min(1).default("ONDC:TRV14"),
    VERSION: z.string().min(1).default("2.0.0"),
    REQUEST_TTL_SECONDS: z.coerce.number().int().positive().default(30),
    SEARCH_CACHE_TTL_SECONDS: z.coerce.number().int().positive().default(60),
    SEARCH_MAX_PAGE_BYTES: z.coerce.number().int().positive().default(280_000),
    SEARCH_MAX_ITEMS_PER_PAGE: z.coerce.number().int().positive().default(40),
    CALLBACK_DISPATCH_ENABLED: z
        .enum(["true", "false"])
        .default("true")
        .transform((value) => value === "true"),
    CALLBACK_TIMEOUT_MS: z.coerce.number().int().positive().default(5_000),
    REQUIRE_SIGNATURE: z
        .enum(["true", "false"])
        .default("false")
        .transform((value) => value === "true"),
    BPP_PRIVATE_KEY: z.string().optional()
});
export const env = EnvSchema.parse(process.env);
export const redisConnection = {
    host: env.REDIS_HOST,
    port: env.REDIS_PORT,
    password: env.REDIS_PASSWORD,
    maxRetriesPerRequest: null
};
