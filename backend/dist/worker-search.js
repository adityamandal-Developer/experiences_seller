import { connectWorkerMongo, disconnectMongo } from "./config/db.js";
import { QueueNames } from "./queues/index.js";
import { logger } from "./utils/logger.js";
import { createInboundWorker } from "./workers/factory.js";
async function main() {
    await connectWorkerMongo("search");
    const worker = await createInboundWorker(QueueNames.search);
    const shutdown = async () => {
        await worker.close();
        await disconnectMongo();
        process.exit(0);
    };
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
}
main().catch((error) => {
    logger.error("search_worker_start_failed", { error: error instanceof Error ? error.message : String(error) });
    process.exit(1);
});
