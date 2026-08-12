import { model, Schema } from "mongoose";

const CallbackDeliveryLogSchema = new Schema(
  {
    transaction_id: { type: String, required: true, index: true },
    message_id: { type: String, required: true },
    action: { type: String, required: true },
    bap_uri: { type: String, required: true },
    page: { current: Number, max: Number },
    attempt: { type: Number, default: 0 },
    status: { type: String, enum: ["PENDING", "SENT", "ACKED", "FAILED", "DEAD"], default: "PENDING" },
    last_error: String,
    response_snapshot: Schema.Types.Mixed
  },
  { timestamps: true }
);

CallbackDeliveryLogSchema.index({ status: 1, updatedAt: 1 });
CallbackDeliveryLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 14 });

export const CallbackDeliveryLog = model("CallbackDeliveryLog", CallbackDeliveryLogSchema);
