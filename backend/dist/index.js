import { connectDefaultMongo, disconnectMongo } from "./config/db.js";
import { env } from "./config/env.js";
import { closeQueues } from "./queues/index.js";
import { createServer } from "./server.js";
import { logger } from "./utils/logger.js";
async function main() {
    await connectDefaultMongo();
    const app = createServer();
    const server = app.listen(env.PORT, () => logger.info("bpp_api_listening", { port: env.PORT }));
    const shutdown = async () => {
        server.close();
        await closeQueues();
        await disconnectMongo();
        process.exit(0);
    };
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
}
main().catch((error) => {
    logger.error("bpp_api_start_failed", { error: error instanceof Error ? error.message : String(error) });
    process.exit(1);
});
