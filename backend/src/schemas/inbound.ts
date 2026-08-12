import { z } from "zod";
import { env } from "../config/env.js";
import type { BecknAction, BecknEnvelope } from "../types/beckn.js";

const ContextSchema = z
  .object({
    domain: z.string(),
    action: z.string(),
    version: z.string(),
    bap_id: z.string().min(1),
    bap_uri: z.string().url(),
    transaction_id: z.string().min(1),
    message_id: z.string().min(1),
    timestamp: z.string().datetime({ offset: true }),
    ttl: z.string().optional(),
    location: z.record(z.unknown()).optional()
  })
  .passthrough();

const EnvelopeSchema = z.object({
  context: ContextSchema,
  message: z.record(z.unknown())
});

const SearchMessageSchema = z.object({
  intent: z.record(z.unknown())
});

const OrderMessageSchema = z.object({
  order: z.record(z.unknown())
});

const StatusMessageSchema = z.object({
  order_id: z.string().min(1)
});

const ActionMessageSchemas: Record<BecknAction, z.ZodType<Record<string, unknown>>> = {
  search: SearchMessageSchema,
  select: OrderMessageSchema,
  init: OrderMessageSchema,
  confirm: OrderMessageSchema,
  status: StatusMessageSchema
};

export function validateInbound(action: BecknAction, payload: unknown): BecknEnvelope {
  const envelope = EnvelopeSchema.parse(payload);
  if (envelope.context.action !== action) {
    throw new z.ZodError([
      {
        code: z.ZodIssueCode.custom,
        path: ["context", "action"],
        message: `context.action must be ${action}`
      }
    ]);
  }
  if (envelope.context.domain !== env.DOMAIN) {
    throw new z.ZodError([
      {
        code: z.ZodIssueCode.custom,
        path: ["context", "domain"],
        message: `unsupported domain ${envelope.context.domain}`
      }
    ]);
  }
  if (envelope.context.version !== env.VERSION) {
    throw new z.ZodError([
      {
        code: z.ZodIssueCode.custom,
        path: ["context", "version"],
        message: `unsupported version ${envelope.context.version}`
      }
    ]);
  }
  const message = ActionMessageSchemas[action].parse(envelope.message);
  return { context: envelope.context, message };
}

export function formatZodPaths(error: z.ZodError): string {
  return error.issues.map((issue) => issue.path.join(".") || "<root>").join(",");
}

export function formatZodMessage(error: z.ZodError): string {
  return error.issues.map((issue) => `${issue.path.join(".") || "<root>"}: ${issue.message}`).join("; ");
}
