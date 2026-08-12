import { RequestLog } from "../models/index.js";
import type { BecknAction, BecknContext, BecknError } from "../types/beckn.js";

export async function logInboundRequest(input: {
  action: BecknAction;
  context: BecknContext;
  payload: unknown;
  ackStatus: "ACK" | "NACK";
  processedStatus?: "RECEIVED" | "QUEUED" | "PROCESSING" | "DONE" | "FAILED";
  error?: BecknError;
}): Promise<string> {
  const doc = await RequestLog.findOneAndUpdate(
    { transaction_id: input.context.transaction_id, message_id: input.context.message_id },
    {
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
    },
    { upsert: true, new: true }
  );
  return doc.id;
}

export async function markRequestProcessing(requestLogId: string): Promise<void> {
  await RequestLog.findByIdAndUpdate(requestLogId, { $set: { processed_status: "PROCESSING" } });
}

export async function markRequestDone(requestLogId: string): Promise<void> {
  await RequestLog.findByIdAndUpdate(requestLogId, { $set: { processed_status: "DONE" } });
}

export async function markRequestFailed(requestLogId: string, error: unknown): Promise<void> {
  await RequestLog.findByIdAndUpdate(requestLogId, {
    $set: {
      processed_status: "FAILED",
      error: {
        message: error instanceof Error ? error.message : String(error)
      }
    }
  });
}
