import { model, Schema } from "mongoose";
import { DescriptorSchema, TagSchema } from "./common.js";

const AddOnSchema = new Schema(
  {
    add_on_id: String,
    descriptor: DescriptorSchema,
    price: { currency: String, value: String },
    quantity: {
      available: { count: Number },
      selected: { count: Number }
    }
  },
  { _id: false }
);

const CancellationTermSchema = new Schema(
  {
    cancellation_fee: { percentage: String },
    fulfillment_state: { descriptor: { code: String } },
    cancel_by: { label: String, duration: String },
    cancellation_eligible: Boolean,
    external_ref: { mimetype: String, url: String }
  },
  { _id: false }
);

const XinputSchema = new Schema(
  {
    head: {
      descriptor: { name: String },
      index: { min: Number, cur: Number, max: Number },
      headings: [String]
    },
    form: {
      id: String,
      mime_type: String,
      url: String,
      resubmit: Boolean,
      multiple_submissions: Boolean
    },
    required: Boolean
  },
  { _id: false }
);

const ItemSchema = new Schema(
  {
    item_id: { type: String, required: true },
    provider_id: { type: String, required: true },
    parent_item_id: { type: String, default: null },
    item_level: { type: Number, required: true, min: 0, max: 3, index: true },
    ancestors: { type: [String], default: [] },
    node_type: { type: String, enum: ["GROUP", "SELLABLE"], required: true, index: true },
    descriptor: DescriptorSchema,
    category_ids: { type: [String], index: true },
    location_ids: { type: [String], index: true },
    fulfillment_ids: [String],
    price: { currency: String, value: Number },
    quantity: {
      minimum: { count: Number },
      maximum: { count: Number },
      available: { count: Number }
    },
    time: { label: String, duration: String },
    add_ons: [AddOnSchema],
    tags: [TagSchema],
    cancellation_terms: [CancellationTermSchema],
    replacement_terms: [{ external_ref: { mimetype: String, url: String } }],
    xinput: XinputSchema,
    creds: [{ type: String }],
    city_codes: { type: [String], index: true },
    validity_window: { start: Date, end: Date },
    requires_additional_details: { type: Boolean, default: false },
    status: { type: String, enum: ["DRAFT", "PUBLISHED", "ARCHIVED"], default: "DRAFT", index: true },
    created_by: String,
    updated_by: String
  },
  { timestamps: true }
);

ItemSchema.pre("validate", function (next) {
  const doc = this as { node_type?: string; price?: unknown; fulfillment_ids?: unknown[]; item_level?: number; ancestors?: unknown[] };
  if (doc.node_type === "SELLABLE") {
    if (doc.price == null) return next(new Error("SELLABLE item requires price"));
    if (!doc.fulfillment_ids?.length) return next(new Error("SELLABLE item requires fulfillment_ids"));
  }
  if ((doc.item_level ?? 0) > 3) return next(new Error("max item hierarchy depth is 3"));
  if ((doc.ancestors?.length ?? 0) !== doc.item_level) return next(new Error("ancestors length must equal item_level"));
  next();
});

ItemSchema.index({ category_ids: 1, status: 1 });
ItemSchema.index({ city_codes: 1, status: 1 });
ItemSchema.index({ provider_id: 1, item_id: 1 }, { unique: true });
ItemSchema.index({ parent_item_id: 1 });
ItemSchema.index({ ancestors: 1 });
ItemSchema.index({ provider_id: 1, item_level: 1, status: 1 });

export const Item = model("Item", ItemSchema);
