import { model, Schema } from "mongoose";
import { DescriptorSchema } from "./common.js";

const StopSchema = new Schema(
  {
    type: String,
    stop_id: String,
    parent_stop_id: String,
    instructions: { additional_desc: { url: String, content_type: String } },
    time: { timestamp: Date, duration: String, range: { start: Date, end: Date } }
  },
  { _id: false }
);

const FulfillmentSchema = new Schema(
  {
    fulfillment_id: { type: String, required: true },
    provider_id: { type: String, required: true, index: true },
    type: String,
    stops: [StopSchema],
    agent: {
      person: { name: String, descriptor: DescriptorSchema },
      organization: { contact: { phone: String, email: String } }
    },
    vehicle: { category: String }
  },
  { timestamps: true }
);

FulfillmentSchema.index({ provider_id: 1, fulfillment_id: 1 }, { unique: true });

export const Fulfillment = model("Fulfillment", FulfillmentSchema);
