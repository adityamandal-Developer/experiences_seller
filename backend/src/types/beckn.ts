export type BecknAction = "search" | "select" | "init" | "confirm" | "status";
export type BecknCallbackAction = `on_${BecknAction}`;

export interface BecknContext {
  domain: string;
  action: string;
  version: string;
  bap_id: string;
  bap_uri: string;
  bpp_id?: string;
  bpp_uri?: string;
  transaction_id: string;
  message_id: string;
  timestamp: string;
  ttl?: string;
  location?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface BecknEnvelope<TMessage extends Record<string, unknown> = Record<string, unknown>> {
  context: BecknContext;
  message: TMessage;
  error?: BecknError;
}

export interface BecknError {
  code: string;
  paths?: string;
  message: string;
}

export interface AckEnvelope {
  message: {
    ack: {
      status: "ACK" | "NACK";
    };
  };
  error?: BecknError;
}

export interface InboundJobData {
  action: BecknAction;
  context: BecknContext;
  message: Record<string, unknown>;
  requestLogId: string;
}

export interface CallbackJobData {
  sourceAction: BecknAction;
  callbackAction: BecknCallbackAction;
  context: BecknContext;
  payload: BecknEnvelope;
  bapUri: string;
  logId: string;
  page?: {
    current: number;
    max: number;
  };
}

export type JsonObject = Record<string, unknown>;
