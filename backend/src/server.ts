import express, { type Request, type Response } from "express";
import { ZodError } from "zod";
import { env } from "./config/env.js";
import { createRedis } from "./config/redis.js";
import { callbackQueue, confirmQueue, enqueueInbound, initQueue, searchQueue, selectQueue, statusQueue } from "./queues/index.js";
import { formatZodMessage, formatZodPaths, validateInbound } from "./schemas/inbound.js";
import { acquireRequestLock } from "./services/idempotency.service.js";
import { checkRateLimit } from "./services/rate-limit.service.js";
import { logInboundRequest, markRequestFailed } from "./services/request-log.service.js";
import type { BecknAction, BecknContext } from "./types/beckn.js";
import { ack, nack, protocolError } from "./utils/beckn.js";
import { logger } from "./utils/logger.js";
import { ExpressAdapter } from "@bull-board/express";
import { createBullBoard } from "@bull-board/api";
import { BullMQAdapter } from "@bull-board/api/bullMQAdapter";

const actions: BecknAction[] = ["search", "select", "init", "confirm", "status"];

function contextFromPayload(payload: unknown): BecknContext | undefined {
  if (!payload || typeof payload !== "object") return undefined;
  const context = (payload as { context?: unknown }).context;
  if (!context || typeof context !== "object") return undefined;
  const record = context as Record<string, unknown>;
  const required = ["domain", "action", "version", "bap_id", "bap_uri", "transaction_id", "message_id", "timestamp"];
  if (!required.every((key) => typeof record[key] === "string")) return undefined;
  return record as BecknContext;
}

function hasSignature(request: Request): boolean {
  return typeof request.header("authorization") === "string" || typeof request.header("x-ondc-signature") === "string";
}

export function createServer(): express.Express {
  const app = express();
  const redis = createRedis();
  const serverAdapter = new ExpressAdapter();
  serverAdapter.setBasePath("/admin/queues");
  createBullBoard({
    queues: [
      new BullMQAdapter(searchQueue),
      new BullMQAdapter(selectQueue),
      new BullMQAdapter(initQueue),
      new BullMQAdapter(confirmQueue),
      new BullMQAdapter(statusQueue),
      new BullMQAdapter(callbackQueue)
    ],
    serverAdapter
  });
  app.disable("x-powered-by");
  app.use(express.json({ limit: "1mb", type: "application/json" }));

  for (const action of actions) {
    app.post(`/${action}`, async (request: Request, response: Response) => {
      let context: BecknContext | undefined;
      try {
        const payload = validateInbound(action, request.body);
        context = payload.context;
        if (env.REQUIRE_SIGNATURE && !hasSignature(request)) {
          const error = protocolError("30001", "Missing request signature", "headers.authorization");
          await logInboundRequest({ action, context, payload: request.body, ackStatus: "NACK", error });
          response.status(400).json(nack(error));
          return;
        }
        if (!(await checkRateLimit(redis, action, context.bap_id))) {
          const error = protocolError("42900", "Rate limit exceeded", "context.bap_id");
          await logInboundRequest({ action, context, payload: request.body, ackStatus: "NACK", error });
          response.status(429).json(nack(error));
          return;
        }
        const isNew = await acquireRequestLock(redis, context);
        const requestLogId = await logInboundRequest({
          action,
          context,
          payload: request.body,
          ackStatus: "ACK",
          processedStatus: isNew ? "QUEUED" : "RECEIVED"
        });
        if (isNew) {
          try {

            await enqueueInbound({ action, context, message: payload.message, requestLogId });
          } catch (error) {

            await markRequestFailed(requestLogId, error);
            throw error;
          }
        }
        response.status(200).json(ack());
      } catch (error) {
        const protocol = error instanceof ZodError
          ? protocolError("30000", formatZodMessage(error), formatZodPaths(error))
          : protocolError("50000", error instanceof Error ? error.message : "Unable to accept request");
        const logContext = context ?? contextFromPayload(request.body);
        if (logContext) {
          await logInboundRequest({ action, context: logContext, payload: request.body, ackStatus: "NACK", error: protocol });
        }
        logger.warn("request_rejected", { action, transaction_id: logContext?.transaction_id, message: protocol.message });
        response.status(error instanceof ZodError ? 400 : 503).json(nack(protocol));
      }
    });
  }

  app.use("/mock-buyer", async (request: Request, response: Response) => {
    console.log(JSON.stringify(request.body, null, 2));
    response.status(200).json(ack());
  })
  app.use("/admin/queues", serverAdapter.getRouter());
  app.use((_request, response) => response.status(404).json(nack(protocolError("40400", "Unknown protocol route"))));
  return app;
}
