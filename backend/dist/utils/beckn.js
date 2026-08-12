import { randomUUID } from "node:crypto";
import { env } from "../config/env.js";
export function ack() {
    return { message: { ack: { status: "ACK" } } };
}
export function nack(error) {
    return { message: { ack: { status: "NACK" } }, error };
}
export function protocolError(code, message, paths) {
    return { code, message, ...(paths ? { paths } : {}) };
}
export function callbackContext(source, action) {
    return {
        ...source,
        action,
        bpp_id: env.BPP_ID,
        bpp_uri: env.BPP_URI,
        message_id: randomUUID(),
        timestamp: new Date().toISOString()
    };
}
export function errorEnvelope(source, action, error) {
    return {
        context: callbackContext(source, action),
        message: {},
        error
    };
}
