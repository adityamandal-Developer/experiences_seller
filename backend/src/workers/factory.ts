import { Worker } from "bullmq";
import { redisConnection } from "../config/env.js";
import { QueueNames } from "../queues/index.js";
import { dispatchCallback } from "../services/callback.service.js";
import type { CallbackJobData, InboundJobData } from "../types/beckn.js";
import { logger } from "../utils/logger.js";
import { processInbound } from "./handlers.js";

export async function createInboundWorker(queueName: "search" | "select" | "init" | "confirm" | "status"): Promise<Worker<InboundJobData>> {
  const worker = new Worker<InboundJobData>(queueName, (job) => processInbound(job.data), { connection: redisConnection, concurrency: 8 });
  worker.on("failed", (job, error) => logger.error("inbound_worker_failed", { queueName, jobId: job?.id, error: error.message }));
  return worker;
}

export async function createCallbackWorker(): Promise<Worker<CallbackJobData>> {
  const worker = new Worker<CallbackJobData>(QueueNames.callback, (job) => dispatchCallback(job.data.logId), { connection: redisConnection, concurrency: 16 });
  worker.on("failed", (job, error) => logger.error("callback_worker_failed", { jobId: job?.id, error: error.message }));
  return worker;
}
