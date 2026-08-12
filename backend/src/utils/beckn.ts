import { randomUUID } from "node:crypto";
import { env } from "../config/env.js";
import type { AckEnvelope, BecknCallbackAction, BecknContext, BecknEnvelope, BecknError } from "../types/beckn.js";

export function ack(): AckEnvelope {
  return { message: { ack: { status: "ACK" } } };
}

export function nack(error: BecknError): AckEnvelope {
  return { message: { ack: { status: "NACK" } }, error };
}

export function protocolError(code: string, message: string, paths?: string): BecknError {
  return { code, message, ...(paths ? { paths } : {}) };
}

export function callbackContext(source: BecknContext, action: BecknCallbackAction): BecknContext {
  return {
    ...source,
    action,
    bpp_id: env.BPP_ID,
    bpp_uri: env.BPP_URI,
    message_id: randomUUID(),
    timestamp: new Date().toISOString()
  };
}

export function errorEnvelope(source: BecknContext, action: BecknCallbackAction, error: BecknError): BecknEnvelope {
  return {
    context: callbackContext(source, action),
    message: {},
    error
  };
}
