import { request } from "undici";
import { env } from "../config/env.js";
import { CallbackDeliveryLog } from "../models/index.js";
import { enqueueCallback } from "../queues/index.js";
import type { BecknCallbackAction, BecknEnvelope } from "../types/beckn.js";
import { ttlDeadline } from "../utils/iso8601.js";
import { logger } from "../utils/logger.js";

export async function scheduleCallback(action: BecknCallbackAction, payload: BecknEnvelope): Promise<void> {
  const log = await CallbackDeliveryLog.create({
    transaction_id: payload.context.transaction_id,
    message_id: payload.context.message_id,
    action,
    bap_uri: payload.context.bap_uri,
    status: "PENDING",
    response_snapshot: payload
  });
  await enqueueCallback({
    sourceAction: action.slice(3) as "search" | "select" | "init" | "confirm" | "status",
    callbackAction: action,
    context: payload.context,
    payload,
    bapUri: payload.context.bap_uri,
    logId: String(log._id)
  });
}

export async function dispatchCallback(logId: string): Promise<void> {
  const delivery = await CallbackDeliveryLog.findById(logId);
  if (!delivery || delivery.status === "ACKED") return;
  const payload = delivery.response_snapshot as BecknEnvelope;
  const expiresAt = ttlDeadline(payload.context.timestamp, payload.context.ttl, env.REQUEST_TTL_SECONDS);
  if (expiresAt && expiresAt.getTime() < Date.now()) {
    await CallbackDeliveryLog.findByIdAndUpdate(logId, { $set: { status: "DEAD", last_error: "Callback TTL elapsed" } });
    return;
  }
  if (!env.CALLBACK_DISPATCH_ENABLED) {
    await CallbackDeliveryLog.findByIdAndUpdate(logId, { $set: { status: "ACKED" } });
    return;
  }

  const target = new URL(payload.context.action, payload.context.bap_uri.endsWith("/") ? payload.context.bap_uri : `${payload.context.bap_uri}/`);
  console.log("target", target)
  try {
    const response = await request(target, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(payload),
      bodyTimeout: env.CALLBACK_TIMEOUT_MS,
      headersTimeout: env.CALLBACK_TIMEOUT_MS
    });
    const responseBody = await response.body.text();
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw new Error(`BAP callback returned ${response.statusCode}: ${responseBody.slice(0, 500)}`);
    }
    await CallbackDeliveryLog.findByIdAndUpdate(logId, {
      $set: { status: "ACKED" },
      $inc: { attempt: 1 }
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown callback delivery error";
    await CallbackDeliveryLog.findByIdAndUpdate(logId, { $set: { status: "FAILED", last_error: message }, $inc: { attempt: 1 } });
    logger.warn("callback_delivery_failed", { logId, message });
    throw error;
  }
}
