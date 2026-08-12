import { model, Schema } from "mongoose";
import { DescriptorSchema } from "./common.js";

const ProviderSchema = new Schema(
  {
    provider_id: { type: String, required: true, unique: true },
    descriptor: DescriptorSchema,
    payments: [{ collected_by: String }],
    time: { range: { start: Date, end: Date } },
    active: { type: Boolean, default: true }
  },
  { timestamps: true }
);

export const Provider = model("Provider", ProviderSchema);
