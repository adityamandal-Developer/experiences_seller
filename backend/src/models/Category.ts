import { model, Schema } from "mongoose";
import { DescriptorSchema } from "./common.js";

const CategorySchema = new Schema(
  {
    category_id: { type: String, required: true },
    provider_id: { type: String, required: true, index: true },
    parent_category_id: { type: String, default: null },
    descriptor: DescriptorSchema
  },
  { timestamps: true }
);

CategorySchema.index({ provider_id: 1, category_id: 1 }, { unique: true });

export const Category = model("Category", CategorySchema);
