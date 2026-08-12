import { connectWorkerMongo, disconnectMongo } from "./config/db.js";
import { QueueNames } from "./queues/index.js";
import { logger } from "./utils/logger.js";
import { createInboundWorker } from "./workers/factory.js";
async function main() {
    await connectWorkerMongo("order");
    const workers = await Promise.all([
        createInboundWorker(QueueNames.select),
        createInboundWorker(QueueNames.init),
        createInboundWorker(QueueNames.confirm),
        createInboundWorker(QueueNames.status)
    ]);
    const shutdown = async () => {
        await Promise.all(workers.map((worker) => worker.close()));
        await disconnectMongo();
        process.exit(0);
    };
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
}
main().catch((error) => {
    logger.error("order_worker_start_failed", { error: error instanceof Error ? error.message : String(error) });
    process.exit(1);
});
