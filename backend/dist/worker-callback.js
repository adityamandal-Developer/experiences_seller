import { connectWorkerMongo, disconnectMongo } from "./config/db.js";
import { logger } from "./utils/logger.js";
import { createCallbackWorker } from "./workers/factory.js";
async function main() {
    await connectWorkerMongo("callback");
    const worker = await createCallbackWorker();
    const shutdown = async () => {
        await worker.close();
        await disconnectMongo();
        process.exit(0);
    };
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
}
main().catch((error) => {
    logger.error("callback_worker_start_failed", { error: error instanceof Error ? error.message : String(error) });
    process.exit(1);
});
