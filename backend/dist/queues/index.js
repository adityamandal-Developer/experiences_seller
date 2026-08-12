import { Queue } from "bullmq";
import { redisConnection } from "../config/env.js";
export const QueueNames = {
    search: "search",
    select: "select",
    init: "init",
    confirm: "confirm",
    status: "status",
    callback: "callback-dispatch"
};
export const searchQueue = new Queue(QueueNames.search, { connection: redisConnection });
export const selectQueue = new Queue(QueueNames.select, { connection: redisConnection });
export const initQueue = new Queue(QueueNames.init, { connection: redisConnection });
export const confirmQueue = new Queue(QueueNames.confirm, { connection: redisConnection });
export const statusQueue = new Queue(QueueNames.status, { connection: redisConnection });
export const callbackQueue = new Queue(QueueNames.callback, { connection: redisConnection });
const queues = {
    search: searchQueue,
    select: selectQueue,
    init: initQueue,
    confirm: confirmQueue,
    status: statusQueue
};
const actionJobOptions = {
    search: { attempts: 2, removeOnComplete: true, removeOnFail: 500, priority: 20 },
    select: { attempts: 3, backoff: { type: "exponential", delay: 1_000 }, removeOnComplete: true, removeOnFail: 500, priority: 5 },
    init: { attempts: 3, backoff: { type: "exponential", delay: 1_000 }, removeOnComplete: true, removeOnFail: 500, priority: 5 },
    confirm: { attempts: 5, backoff: { type: "exponential", delay: 2_000 }, removeOnComplete: true, removeOnFail: 500, priority: 1 },
    status: { attempts: 2, removeOnComplete: true, removeOnFail: 500, priority: 10 }
};
export async function enqueueInbound(data) {
    const queue = queues[data.action];
    await queue.add(data.action, data, {
        ...actionJobOptions[data.action],
        jobId: `${data.context.transaction_id}_${data.context.message_id}`
    });
}
export async function enqueueCallback(data, delay = 0) {
    await callbackQueue.add(data.callbackAction, data, {
        attempts: 5,
        backoff: { type: "exponential", delay: 1_000 },
        delay,
        removeOnComplete: true,
        removeOnFail: 1_000,
        jobId: data.logId
    });
}
export async function closeQueues() {
    await Promise.all([
        searchQueue.close(),
        selectQueue.close(),
        initQueue.close(),
        confirmQueue.close(),
        statusQueue.close(),
        callbackQueue.close()
    ]);
}
