import { RequestLog } from "../models/index.js";
export async function logInboundRequest(input) {
    const doc = await RequestLog.findOneAndUpdate({ transaction_id: input.context.transaction_id, message_id: input.context.message_id }, {
        $setOnInsert: {
            transaction_id: input.context.transaction_id,
            message_id: input.context.message_id,
            action: input.action,
            bap_id: input.context.bap_id,
            context: input.context,
            payload: input.payload
        },
        $set: {
            ack_status: input.ackStatus,
            processed_status: input.processedStatus ?? "RECEIVED",
            error: input.error
        }
    }, { upsert: true, new: true });
    return doc.id;
}
export async function markRequestProcessing(requestLogId) {
    await RequestLog.findByIdAndUpdate(requestLogId, { $set: { processed_status: "PROCESSING" } });
}
export async function markRequestDone(requestLogId) {
    await RequestLog.findByIdAndUpdate(requestLogId, { $set: { processed_status: "DONE" } });
}
export async function markRequestFailed(requestLogId, error) {
    await RequestLog.findByIdAndUpdate(requestLogId, {
        $set: {
            processed_status: "FAILED",
            error: {
                message: error instanceof Error ? error.message : String(error)
            }
        }
    });
}
