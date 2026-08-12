import { model, Schema } from "mongoose";

const FormSubmissionSchema = new Schema(
  {
    transaction_id: { type: String, required: true, index: true },
    item_id: { type: String, required: true },
    form_id: { type: String, required: true },
    submission_id: { type: String, index: true },
    status: { type: String, enum: ["PENDING", "SUCCESS", "FAILED"], default: "PENDING" }
  },
  { timestamps: true }
);

FormSubmissionSchema.index({ transaction_id: 1, item_id: 1 }, { unique: true });

export const FormSubmission = model("FormSubmission", FormSubmissionSchema);
