import { model, Schema } from "mongoose";
import { DescriptorSchema } from "./common.js";

const OperationalTimeSchema = new Schema(
  {
    label: String,
    days: String,
    schedule: { holidays: [Date] },
    range: { start: Date, end: Date }
  },
  { _id: false }
);

const LocationSchema = new Schema(
  {
    location_id: { type: String, required: true },
    provider_id: { type: String, required: true, index: true },
    gps: String,
    city_code: { type: String, required: true },
    descriptor: DescriptorSchema,
    rating: String,
    time: [OperationalTimeSchema]
  },
  { timestamps: true }
);

LocationSchema.index({ provider_id: 1, location_id: 1 }, { unique: true });
LocationSchema.index({ city_code: 1 });

export const Location = model("Location", LocationSchema);
