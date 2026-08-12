import { model, Schema } from "mongoose";

const RequestLogSchema = new Schema(
  {
    transaction_id: { type: String, required: true, index: true },
    message_id: { type: String, required: true },
    action: { type: String, required: true, index: true },
    bap_id: String,
    context: Schema.Types.Mixed,
    payload: Schema.Types.Mixed,
    ack_status: { type: String, enum: ["ACK", "NACK"] },
    processed_status: {
      type: String,
      enum: ["RECEIVED", "QUEUED", "PROCESSING", "DONE", "FAILED"],
      default: "RECEIVED"
    },
    error: Schema.Types.Mixed
  },
  { timestamps: true }
);

RequestLogSchema.index({ transaction_id: 1, message_id: 1 }, { unique: true });
RequestLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 30 });

export const RequestLog = model("RequestLog", RequestLogSchema);
