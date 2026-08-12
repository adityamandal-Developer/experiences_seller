import { model, Schema } from "mongoose";

const AuthorizationSchema = new Schema(
  {
    type: String,
    token: String,
    valid_to: Date,
    status: { type: String, enum: ["UNCLAIMED", "CLAIMED", "EXPIRED"], default: "UNCLAIMED" }
  },
  { _id: false }
);

const OrderStopSchema = new Schema(
  {
    type: String,
    stop_id: String,
    parent_stop_id: String,
    time: { timestamp: Date, duration: String },
    authorization: AuthorizationSchema
  },
  { _id: false }
);

const OrderFulfillmentSchema = new Schema(
  {
    fulfillment_id: String,
    type: String,
    state: { descriptor: { code: String } },
    stops: [OrderStopSchema],
    agent: Schema.Types.Mixed,
    vehicle: { category: String }
  },
  { _id: false }
);

const OrderItemSchema = new Schema(
  {
    item_id: String,
    parent_item_id: String,
    quantity: { selected: { count: Number } },
    add_ons: [{ add_on_id: String, quantity: { selected: { count: Number } } }],
    xinput: {
      form: { id: String },
      form_response: { status: String, submission_id: String }
    }
  },
  { _id: false }
);

const QuoteBreakupSchema = new Schema(
  {
    title: String,
    item: Schema.Types.Mixed,
    price: { currency: String, value: Number }
  },
  { _id: false }
);

const PaymentSchema = new Schema(
  {
    payment_id: String,
    collected_by: String,
    status: { type: String, enum: ["NOT-PAID", "PAID", "REFUNDED"] },
    type: String,
    params: {
      transaction_id: String,
      amount: Number,
      currency: String
    }
  },
  { _id: false }
);

const OrderSchema = new Schema(
  {
    transaction_id: { type: String, required: true, unique: true, index: true },
    order_id: { type: String, index: true, sparse: true, unique: true },
    bap_id: { type: String, required: true, index: true },
    bap_uri: String,
    provider_id: { type: String, required: true },
    status: {
      type: String,
      enum: ["DRAFT", "INITIALIZED", "CONFIRMED", "ACTIVE", "COMPLETED", "CANCELLED"],
      default: "DRAFT",
      index: true
    },
    items: [OrderItemSchema],
    fulfillments: [OrderFulfillmentSchema],
    billing: { name: String, email: String, phone: String },
    quote: { breakup: [QuoteBreakupSchema], price: { currency: String, value: Number } },
    payments: [PaymentSchema],
    cancellation_terms: Schema.Types.Mixed,
    replacement_terms: Schema.Types.Mixed,
    tags: Schema.Types.Mixed,
    provider_snapshot: Schema.Types.Mixed,
    order_snapshot: Schema.Types.Mixed,
    last_action: { type: String, enum: ["select", "init", "confirm", "status"] },
    last_message_id: String
  },
  { timestamps: true }
);

OrderSchema.index({ bap_id: 1, status: 1, createdAt: -1 });
OrderSchema.index({ "payments.params.transaction_id": 1 });

export const Order = model("Order", OrderSchema);
