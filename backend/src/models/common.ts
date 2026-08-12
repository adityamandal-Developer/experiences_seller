import { Schema } from "mongoose";

export const ImageSchema = new Schema(
  {
    url: String,
    size_type: String
  },
  { _id: false }
);

export const DescriptorSchema = new Schema(
  {
    name: String,
    code: String,
    short_desc: String,
    long_desc: String,
    images: [ImageSchema]
  },
  { _id: false }
);

export const TagListEntrySchema = new Schema(
  {
    descriptor: { code: String, name: String },
    value: String
  },
  { _id: false }
);

export const TagSchema = new Schema(
  {
    descriptor: { code: String, name: String },
    display: { type: Boolean, default: true },
    list: [TagListEntrySchema]
  },
  { _id: false }
);
