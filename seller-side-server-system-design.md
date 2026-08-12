# Seller-Side (BPP) Server — System Design
### Domain: ONDC:TRV14 (Culture & Heritage / Ticketing) — Node.js + TypeScript + MongoDB + Redis/BullMQ

---

## 0. What we are building, in one paragraph

A **BPP (Beckn Provider Platform) server** — what you're calling the "seller-side server" — receives Beckn-protocol
requests (`search`, `select`, `init`, `confirm`, `status` ...) from buyer apps (BAPs) on our endpoints
(`/search`, `/select`, `/init`, `/confirm`, `/status`). For every request we:

1. Validate the request synchronously and reply **ACK** (schema/signature valid → we *will* process it) or
   **NACK** (invalid → we will not process it) — this is the HTTP response to the incoming call itself.
2. If ACK'd, we process the request **asynchronously** and POST the real result to
   `context.bap_uri/on_<action>` (e.g. `on_search`, `on_select`, `on_init`, `on_confirm`, `on_status`).

The hard engineering problems are:

- `search` is **fan-out**: one request can produce **multiple `on_search` callbacks** (catalog paginated into chunks).
- `select → init → confirm → status` is a **stateful, ordered flow** that shares one `transaction_id`, and `select`
  can itself be **two round trips** if an item requires a form (`xinput`) — first `on_select` returns a form URL,
  buyer fills it out, second `select` carries `form_response.submission_id`, second `on_select` confirms it.
- We must survive **bursty, duplicate, and out-of-order** buyer traffic without falling over, while keeping
  `select/init/confirm/status` (order-critical, low volume, high priority) unaffected by `search` (catalog-heavy,
  high volume, low priority).

---

## 1. High-Level Architecture

```
                                   ┌─────────────────────────────┐
                                   │        Load Balancer         │
                                   └───────────────┬───────────────┘
                                                    │
                         ┌──────────────────────────▼──────────────────────────┐
                         │                Ingestion API (Express)              │
                         │  /search /select /init /confirm /status /on_*(BAP)  │
                         │  - Auth (Ed25519 signature verify)                  │
                         │  - Schema validation (zod/ajv per action)           │
                         │  - Idempotency check (Redis SETNX on message_id)    │
                         │  - Responds ACK/NACK within TTL (sync, <500ms)      │
                         └───────────────┬──────────────────────────────────────┘
                                          │ enqueue job (context + message)
                                          ▼
                         ┌───────────────────────────────────────┐
                         │              Redis (BullMQ)            │
                         │  queue:search   queue:select           │
                         │  queue:init     queue:confirm          │
                         │  queue:status   queue:callback-dispatch│
                         └───────┬─────────────────────┬──────────┘
                                 │                      │
                 ┌───────────────▼───────────┐   ┌──────▼────────────────────┐
                 │   Worker Pool: ORDER FLOW   │   │  Worker Pool: SEARCH     │
                 │  (select/init/confirm/      │   │  (catalog query,         │
                 │   status) — high priority,  │   │   pagination/chunking)  │
                 │   low concurrency, strict    │   │  high concurrency,      │
                 │   correctness                │   │  best-effort latency    │
                 └───────────────┬───────────┘   └──────┬───────────────────┘
                                 │                        │
                                 ▼                        ▼
                         ┌────────────────────────────────────┐
                         │              MongoDB                │
                         │  providers, categories, locations,  │
                         │  items, fulfillments, orders,       │
                         │  form_submissions, requests_log,    │
                         │  callback_delivery_log              │
                         └────────────────────────────────────┘
                                 │
                                 ▼
                 ┌───────────────────────────────────────────┐
                 │        Callback Dispatcher (Worker)         │
                 │  POST context.bap_uri/on_<action>           │
                 │  - sign response                            │
                 │  - retry w/ exponential backoff              │
                 │  - respects context.ttl                     │
                 │  - logs every attempt (DLQ on exhaustion)   │
                 └───────────────────────────────────────────┘
```

**Why split into per-action queues instead of one shared queue?** If `search` (which can be 10–100x the volume of
order-flow calls) shares a queue/worker pool with `confirm`, a burst of searches will starve `confirm` jobs behind
it — and `confirm` is the one action that must never feel slow (it's the payment-confirmation step). Physical
isolation (separate queues **and** separate worker processes/pods) guarantees `select/init/confirm/status` get
dedicated CPU/DB-connection budget regardless of how hot `search` gets.

---

## 2. Request Lifecycle (every action, same skeleton)

```
BAP                          BPP Ingestion API                 Redis/BullMQ            Worker            BAP (on_*)
 │  POST /search {context,message}                                                                          │
 │ ───────────────────────────►│                                                                             │
 │                              │ verify signature                                                           │
 │                              │ validate schema                                                             │
 │                              │ idempotency check (message_id)                                              │
 │                              │──► enqueue job ─────────────►│                                              │
 │  200 {message:{ack:{status:"ACK"}}}                         │                                              │
 │◄─────────────────────────────                               │──► worker picks up job                      │
 │                                                                    │ build catalog/order response           │
 │                                                                    │──► enqueue callback dispatch job        │
 │                                                                                                              │
 │◄─────────────────────────────────────────────────────────────────────── POST bap_uri/on_search {..} ───────│
 │  (buyer's server replies 200 {ack} to US for this callback)                                                 │
```

Key rule: **the sync HTTP response is only ever an ACK/NACK.** We never compute the real answer inside the request
handler — that would tie up the HTTP thread/connection pool and blow the `context.ttl` (usually `PT30S`) budget the
moment traffic spikes. All real work happens in a worker, off the request path.

**NACK conditions** (reject before even queuing):
- Signature/auth failure
- JSON schema validation failure (missing `context.transaction_id`, `context.bap_uri`, `context.domain` mismatch, etc.)
- `context.action` doesn't match the endpoint hit
- Duplicate `message_id` already fully processed (idempotent short-circuit — respond ACK again, don't reprocess, don't NACK — NACK is for protocol violations, not duplicates)
- Unknown/unsupported `context.domain` or version

---

## 3. Action-by-Action Design

### 3.1 `search` → `on_search` (fan-out / pagination)

From `search.json`: buyer sends `intent.category.descriptor.code` (e.g. `CULTURE_HERITAGE`), a fulfillment
`stops[0].location.city.code` + `time.range` (date window), and `payment.collected_by`.

**Processing:**
1. Worker translates intent → Mongo query against the `items` collection (see §5) filtering on
   `{category_ids, city_codes, status: "PUBLISHED", node_type: "SELLABLE"}` plus a validity-window check — we
   only ever *match* on the bookable leaves, never on `GROUP` nodes directly.
2. **Pull in the breadcrumb chain.** Each matched leaf carries `ancestors` (its full parent chain, up to 3
   items — see the Item schema in §4 and the CMS design doc for how that hierarchy is authored). One extra
   query — `Item.find({ item_id: { $in: allAncestorIds } })` — fetches every `GROUP` node those leaves hang
   off of, deduplicated. This is *why* the original sample payloads always ship an abstract parent (`I0`)
   alongside the real items (`I1`/`I2`) — the BAP can't render "choose ticket type → choose age category →
   book" without those intermediate nodes in the flat `items[]` array:
   ```ts
   async function buildSearchResultItems(matchedLeaves: Item[]) {
     const ancestorIds = new Set<string>();
     matchedLeaves.forEach(i => i.ancestors.forEach(a => ancestorIds.add(a)));
     const groups = await Item.find({ item_id: { $in: [...ancestorIds] } });
     return dedupeById([...groups, ...matchedLeaves]); // flat, parent_item_id links intact, up to 3 levels deep
   }
   ```
3. Build the full matching catalog payload (provider descriptor, categories, locations, fulfillments, items,
   quote-less pricing) exactly like `on_search1/2/3.json`.
3. **Chunk it.** ONDC/Beckn payloads should stay well under ~1–2MB (practically we target **≤ 250–300 KB per
   `on_search` call**, or a max item count per page — whichever hits first). We saw this exact pattern in the
   sample files: `on_search1.json` (page 1, `MAX_PAGE_NUMBER=2`, no items — provider/category/location page) and
   `on_search2.json` + `on_search3.json` (page 1 & 2 of items, each tagged with `PAGINATION_ID`,
   `CURRENT_PAGE_NUMBER`, `MAX_PAGE_NUMBER`). This tells us BPPs are expected to split **descriptor/metadata**
   from **items**, and split **items** further across pages using the `PAGINATION` tag block.
4. Each chunk becomes its own callback-dispatch job → its own `POST bap_uri/on_search`, each with a **new
   `message_id`** but the **same `transaction_id`**, and its own `PAGINATION` tag (`PAGINATION_ID`,
   `CURRENT_PAGE_NUMBER`, `MAX_PAGE_NUMBER`).
5. Dispatch pages **sequentially with a small stagger** (e.g. 100–200ms apart), not all at once — buyer apps often
   process callbacks in arrival order and a thundering herd of parallel POSTs to the same buyer endpoint can trip
   their own rate limits.

**Chunking algorithm (pseudocode):**
```
function chunkCatalog(items, maxBytes = 280_000, maxItemsPerPage = 40):
  pages = []
  current = []
  for item in items:
    tentative = current + [item]
    if byteSize(tentative) > maxBytes or len(tentative) > maxItemsPerPage:
      pages.push(current)
      current = [item]
    else:
      current = tentative
  if current: pages.push(current)
  return pages   // pages.length == MAX_PAGE_NUMBER
```

**Caching:** identical `(category_code, city_code, date_range)` searches within a short TTL (30–60s) are extremely
common (multiple BAPs searching the same thing, or one BAP retrying). Cache the **assembled, already-chunked**
page payloads in Redis keyed by a hash of the normalized intent, TTL ~60s. Cache hit = skip Mongo aggregation
entirely, just re-stamp `context` (new `message_id`, new `transaction_id` from the new request, fresh timestamp)
and dispatch. This is the single biggest lever for search throughput since `search` volume >> order volume.

---

### 3.2 `select` → `on_select` (single-shot, or two-step with `xinput` form)

From `select.json` → `on_select.json` → (if form required) buyer fills form → `select2.json` (now items carry
`xinput.form_response.submission_id`) → `on_select2.json` (form confirmed, form_response echoed back without the
form URL, since it's done).

**Rule encoded in the data:** an item needs a form when its search-time record had
`tags[FARE_POLICY].ADDITIONAL_DETAILS_REQUIRED = "TRUE"` (see `I1`/`I2` in `on_search2/3.json`). At `on_select`
time, if any selected item has that flag, we attach `xinput.form` (id, url, mime_type, resubmit,
multiple_submissions) to that item in the response — buyer app renders/opens the form.

**State machine per item, tracked in `form_submissions` collection:**
```
PENDING → (buyer submits form externally) → SUCCESS/FAILED
```
When the **second** `select` call arrives carrying `xinput.form_response.submission_id`, the worker:
1. Looks up `form_submissions` by `submission_id` (must match `form.id` + item id we handed out).
2. Marks it `SUCCESS`, and this time the corresponding item in `on_select` response has **no `form` block**, just
   `xinput.form.id` + `xinput.form_response.status = "SUCCESS"` (exactly like `on_select2.json`).
3. If an item didn't need a form (like `I5`, the add-on), it just passes through untouched on both round trips.

**Why this matters for the order collection design:** a `select`/`on_select` pair does **not** create a final
order — it's a quote. We persist it as an `orders` document in `DRAFT` status keyed by `transaction_id`, and
`init`/`confirm` **update the same document** rather than creating new ones. This is the reason `transaction_id`
must be the natural key for the whole booking flow (as you noted — search transaction_ids are throwaway/cache
keys, but select→confirm→status share one).

---

### 3.3 `init` → `on_init`

From `init.json`: same items/fulfillments as `select`, but now `payments[0].status = "NOT-PAID"`, `type =
"PRE-ORDER"`, `collected_by = "BAP"`. Worker:
1. Loads the `orders` doc by `transaction_id` (must exist from `select`, else this is an out-of-order/invalid call
   → reject with NACK-level validation error, or a Beckn `error` object in `on_init` if we already ACK'd).
2. Attaches/validates `billing` (only appears from `init` onward, per `on_init.json`).
3. Freezes the final `quote.breakup` + `quote.price` (matches what `on_select` computed) and stores it.
4. Advances order status: `DRAFT → INITIALIZED`.

### 3.4 `confirm` → `on_confirm`

From `confirm.json` → `on_confirm.json`: payment now `status = "PAID"` with a real `payments[0].params.transaction_id`
(the payment gateway's txn id — **different from the Beckn `transaction_id`**, don't conflate the two in the
schema). Worker:
1. Verifies payment (webhook/gateway check — out of scope here, but this is where you'd hook Razorpay/PhonePe
   verification).
2. Assigns the durable **`order.id`** (`"01"` in the sample — this is *our* order number, not the Beckn
   `transaction_id`; used going forward by `status` calls).
3. Generates fulfillment `stops[].authorization` — the QR ticket (`type: "QR"`, base64 `token`, `valid_to`,
   `status: "UNCLAIMED"`).
4. Sets `fulfillments[0].state.descriptor.code = "CONFIRMED"`, `order.status = "ACTIVE"`, stamps
   `created_at`/`updated_at`.
5. Order status: `INITIALIZED → CONFIRMED`.

### 3.5 `status` → `on_status`

From `status.json` (just `{order_id}`) → `on_status.json`: worker looks up by **`order.id`**, not
`transaction_id` (the request only sends `order_id`), returns current snapshot. In the sample, fulfillment state
has moved to `COMPLETED` and the QR `status` flipped `UNCLAIMED → CLAIMED` (ticket was scanned at the gate) and
`order.status = "COMPLETED"`. This tells us `status` is a **pure read** most of the time, but the *data* backing
it (QR claim state, fulfillment state) is mutated by an **out-of-band event** (a gate-scanner service calling into
our own internal API, or a scheduled job) — `on_status` itself never advances state, it just reports it.

---

## 4. MongoDB Schema (Mongoose)

Design principles:
- **Catalog** (provider/category/location/item/fulfillment templates) is written rarely, read very often →
  optimize for query speed, denormalize the fields needed for search filtering directly onto `items`.
- **Order** documents are written a handful of times per transaction (select→init→confirm→status-updates) and
  read by `order.id` → optimize for single-document upsert-by-key, not joins.
- **Request/callback logs** are append-only, high volume, short retention → TTL-indexed.

```ts
// ─────────────────────────────────────────────────────────────
// models/Provider.ts
// ─────────────────────────────────────────────────────────────
import { Schema, model } from "mongoose";

const ImageSchema = new Schema({ url: String, size_type: String }, { _id: false });

const DescriptorSchema = new Schema(
  {
    name: String,
    code: String,
    short_desc: String,
    long_desc: String,
    images: [ImageSchema],
  },
  { _id: false }
);

const ProviderSchema = new Schema(
  {
    provider_id: { type: String, required: true, unique: true }, // "P1"
    descriptor: DescriptorSchema,
    payments: [{ collected_by: String }],
    time: { range: { start: Date, end: Date } },
    active: { type: Boolean, default: true },
  },
  { timestamps: true }
);

export const Provider = model("Provider", ProviderSchema);


// ─────────────────────────────────────────────────────────────
// models/Category.ts  (provider's category tree: C1..C10 in samples)
// ─────────────────────────────────────────────────────────────
const CategorySchema = new Schema(
  {
    category_id: { type: String, required: true }, // "C2"
    provider_id: { type: String, required: true, index: true },
    parent_category_id: { type: String, default: null },
    descriptor: DescriptorSchema,
  },
  { timestamps: true }
);
CategorySchema.index({ provider_id: 1, category_id: 1 }, { unique: true });
export const Category = model("Category", CategorySchema);


// ─────────────────────────────────────────────────────────────
// models/Location.ts  (L1 Qutab Minar, L2 Red Fort ...)
// ─────────────────────────────────────────────────────────────
const OperationalTimeSchema = new Schema(
  {
    label: String, // OPERATIONAL_HOURS | HOLIDAY
    days: String,  // "1,2,3,4,5,6,7"
    schedule: { holidays: [Date] },
    range: { start: Date, end: Date },
  },
  { _id: false }
);

const LocationSchema = new Schema(
  {
    location_id: { type: String, required: true }, // "L1"
    provider_id: { type: String, required: true, index: true },
    gps: String,
    city_code: { type: String, required: true, index: true }, // "std:011"
    descriptor: DescriptorSchema,
    rating: String,
    time: [OperationalTimeSchema],
  },
  { timestamps: true }
);
LocationSchema.index({ provider_id: 1, location_id: 1 }, { unique: true });
LocationSchema.index({ city_code: 1 });
export const Location = model("Location", LocationSchema);


// ─────────────────────────────────────────────────────────────
// models/Fulfillment.ts  (F1/F2 templates — VISIT with stops)
// ─────────────────────────────────────────────────────────────
const StopSchema = new Schema(
  {
    type: String,       // START | CHECKPOINT | END
    stop_id: String,
    parent_stop_id: String,
    instructions: { additional_desc: { url: String, content_type: String } },
    time: { timestamp: Date, duration: String, range: { start: Date, end: Date } },
  },
  { _id: false }
);

const FulfillmentSchema = new Schema(
  {
    fulfillment_id: { type: String, required: true }, // "F1"
    provider_id: { type: String, required: true, index: true },
    type: String, // "VISIT"
    stops: [StopSchema],
    agent: {
      person: { name: String, descriptor: DescriptorSchema },
      organization: { contact: { phone: String, email: String } },
    },
    vehicle: { category: String }, // "SITE"
  },
  { timestamps: true }
);
FulfillmentSchema.index({ provider_id: 1, fulfillment_id: 1 }, { unique: true });
export const Fulfillment = model("Fulfillment", FulfillmentSchema);


// ─────────────────────────────────────────────────────────────
// models/Item.ts  — THE hot-path search collection. Denormalized on purpose.
// ─────────────────────────────────────────────────────────────
const TagListEntrySchema = new Schema(
  { descriptor: { code: String, name: String }, value: String },
  { _id: false }
);
const TagSchema = new Schema(
  {
    descriptor: { code: String, name: String },
    display: { type: Boolean, default: true },
    list: [TagListEntrySchema],
  },
  { _id: false }
);

const AddOnSchema = new Schema(
  {
    add_on_id: String, // "A1"
    descriptor: DescriptorSchema,
    price: { currency: String, value: String },
    quantity: {
      available: { count: Number },
      selected: { count: Number },
    },
  },
  { _id: false }
);

const CancellationTermSchema = new Schema(
  {
    cancellation_fee: { percentage: String },
    fulfillment_state: { descriptor: { code: String } },
    cancel_by: { label: String, duration: String },
    cancellation_eligible: Boolean,
    external_ref: { mimetype: String, url: String },
  },
  { _id: false }
);

const XinputSchema = new Schema(
  {
    head: {
      descriptor: { name: String },
      index: { min: Number, cur: Number, max: Number },
      headings: [String],
    },
    form: {
      id: String,          // "F01"
      mime_type: String,
      url: String,
      resubmit: Boolean,
      multiple_submissions: Boolean,
    },
    required: Boolean,
  },
  { _id: false }
);

const ItemSchema = new Schema(
  {
    item_id: { type: String, required: true },       // "I1"
    provider_id: { type: String, required: true },
    parent_item_id: { type: String, default: null },  // null only for the level-0 root product

    // ── Hierarchy (up to 3 levels below root — see CMS design doc for the authoring UI) ──
    item_level: { type: Number, required: true, min: 0, max: 3, index: true },
    // 0 = root product ("taj mahal"), 1/2/3 = increasing depth
    ancestors: { type: [String], default: [], index: true },
    // materialized path root→...→immediate parent, e.g. ["123","1234","12341"]
    // lets `search` pull a matched leaf's whole breadcrumb chain in one query (see §3.1 below)
    node_type: { type: String, enum: ["GROUP", "SELLABLE"], required: true, index: true },
    // GROUP = organizational only (no price/qty), SELLABLE = the actual bookable SKU.
    // A branch can become SELLABLE at level 1, 2, OR 3 — depth doesn't have to be uniform.

    descriptor: DescriptorSchema,
    category_ids: { type: [String], index: true },     // ["C2"]
    location_ids: { type: [String], index: true },     // ["L1"]
    fulfillment_ids: [String],
    price: { currency: String, value: Number },        // required for SELLABLE, absent for GROUP
    quantity: {
      minimum: { count: Number },
      maximum: { count: Number },
      available: { count: Number },
    },
    time: { label: String, duration: String },          // VALIDITY, "P2D"
    add_ons: [AddOnSchema],
    tags: [TagSchema],
    cancellation_terms: [CancellationTermSchema],
    replacement_terms: [{ external_ref: { mimetype: String, url: String } }],
    xinput: XinputSchema,
    creds: [{ type: String }],

    // Denormalized fields purely to make `search` filtering a single index scan:
    city_codes: { type: [String], index: true },        // copied from Location docs at write time
    validity_window: { start: Date, end: Date },         // resolved from time.duration + provider availability
    requires_additional_details: { type: Boolean, default: false }, // from FARE_POLICY tag, cached

    // ── Publish workflow (owned/written by the CMS; read-only from the seller-side API's POV) ──
    status: { type: String, enum: ["DRAFT", "PUBLISHED", "ARCHIVED"], default: "DRAFT", index: true },
    created_by: String,
    updated_by: String,
  },
  { timestamps: true }
);

// SELLABLE-only requirements + hierarchy consistency (enforced by the CMS write path)
ItemSchema.pre("validate", function (next) {
  if (this.node_type === "SELLABLE") {
    if (this.price == null) return next(new Error("SELLABLE item requires price"));
    if (!this.fulfillment_ids?.length) return next(new Error("SELLABLE item requires fulfillment_ids"));
  }
  if (this.item_level > 3) return next(new Error("max item hierarchy depth is 3"));
  if (this.ancestors.length !== this.item_level) return next(new Error("ancestors length must equal item_level"));
  next();
});

// The query that matters most: search by category + city + date-window + published-only
ItemSchema.index({ category_ids: 1, city_codes: 1, status: 1 });
ItemSchema.index({ provider_id: 1, item_id: 1 }, { unique: true });
ItemSchema.index({ parent_item_id: 1 });
ItemSchema.index({ ancestors: 1 });                       // "give me the whole subtree under X"
ItemSchema.index({ provider_id: 1, item_level: 1, status: 1 });
export const Item = model("Item", ItemSchema);


// ─────────────────────────────────────────────────────────────
// models/Order.ts — one doc per transaction_id, mutated across select→init→confirm→status
// ─────────────────────────────────────────────────────────────
const AuthorizationSchema = new Schema(
  {
    type: String,   // "QR"
    token: String,  // base64
    valid_to: Date,
    status: { type: String, enum: ["UNCLAIMED", "CLAIMED", "EXPIRED"], default: "UNCLAIMED" },
  },
  { _id: false }
);

const OrderStopSchema = new Schema(
  {
    type: String,
    stop_id: String,
    parent_stop_id: String,
    time: { timestamp: Date, duration: String },
    authorization: AuthorizationSchema,
  },
  { _id: false }
);

const OrderFulfillmentSchema = new Schema(
  {
    fulfillment_id: String,
    type: String,
    state: { descriptor: { code: String } }, // CONFIRMED | COMPLETED | CANCELLED
    stops: [OrderStopSchema],
    agent: Schema.Types.Mixed,
    vehicle: { category: String },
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
      form_response: { status: String, submission_id: String },
    },
  },
  { _id: false }
);

const QuoteBreakupSchema = new Schema(
  {
    title: String, // BASE_FARE | TAX | ADD_ONS | CONVENIENCE_FEE
    item: Schema.Types.Mixed,
    price: { currency: String, value: Number },
  },
  { _id: false }
);

const PaymentSchema = new Schema(
  {
    payment_id: String, // "PA1"
    collected_by: String,
    status: { type: String, enum: ["NOT-PAID", "PAID", "REFUNDED"] },
    type: String, // "PRE-ORDER"
    params: {
      transaction_id: String, // gateway txn id — NOT the beckn transaction_id
      amount: Number,
      currency: String,
    },
  },
  { _id: false }
);

const OrderSchema = new Schema(
  {
    transaction_id: { type: String, required: true, unique: true, index: true }, // beckn txn id — natural key
    order_id: { type: String, index: true, sparse: true, unique: true },          // assigned at confirm ("01")
    bap_id: { type: String, required: true, index: true },
    bap_uri: String,
    provider_id: { type: String, required: true },

    status: {
      type: String,
      enum: ["DRAFT", "INITIALIZED", "CONFIRMED", "ACTIVE", "COMPLETED", "CANCELLED"],
      default: "DRAFT",
      index: true,
    },

    items: [OrderItemSchema],
    fulfillments: [OrderFulfillmentSchema],
    billing: { name: String, email: String, phone: String },
    quote: { breakup: [QuoteBreakupSchema], price: { currency: String, value: Number } },
    payments: [PaymentSchema],
    cancellation_terms: Schema.Types.Mixed,
    replacement_terms: Schema.Types.Mixed,
    tags: Schema.Types.Mixed,

    last_action: { type: String, enum: ["select", "init", "confirm", "status"] },
    last_message_id: String, // most recently processed message_id, for idempotency
  },
  { timestamps: true } // gives created_at / updated_at for free
);

OrderSchema.index({ bap_id: 1, status: 1, createdAt: -1 });
OrderSchema.index({ "payments.params.transaction_id": 1 });
export const Order = model("Order", OrderSchema);


// ─────────────────────────────────────────────────────────────
// models/FormSubmission.ts — tracks xinput form round-trips per select
// ─────────────────────────────────────────────────────────────
const FormSubmissionSchema = new Schema(
  {
    transaction_id: { type: String, required: true, index: true },
    item_id: { type: String, required: true },        // "I1"
    form_id: { type: String, required: true },          // "F01"
    submission_id: { type: String, index: true },
    status: { type: String, enum: ["PENDING", "SUCCESS", "FAILED"], default: "PENDING" },
  },
  { timestamps: true }
);
FormSubmissionSchema.index({ transaction_id: 1, item_id: 1 }, { unique: true });
export const FormSubmission = model("FormSubmission", FormSubmissionSchema);


// ─────────────────────────────────────────────────────────────
// models/RequestLog.ts — append-only audit of every inbound call, idempotency source of truth
// ─────────────────────────────────────────────────────────────
const RequestLogSchema = new Schema(
  {
    transaction_id: { type: String, required: true, index: true },
    message_id: { type: String, required: true },
    action: { type: String, required: true, index: true }, // search|select|init|confirm|status
    bap_id: String,
    context: Schema.Types.Mixed,
    payload: Schema.Types.Mixed,
    ack_status: { type: String, enum: ["ACK", "NACK"] },
    processed_status: {
      type: String,
      enum: ["RECEIVED", "QUEUED", "PROCESSING", "DONE", "FAILED"],
      default: "RECEIVED",
    },
    error: Schema.Types.Mixed,
  },
  { timestamps: true }
);
// idempotency: the same (transaction_id, message_id) must never be double-processed
RequestLogSchema.index({ transaction_id: 1, message_id: 1 }, { unique: true });
RequestLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 30 }); // 30-day TTL
export const RequestLog = model("RequestLog", RequestLogSchema);


// ─────────────────────────────────────────────────────────────
// models/CallbackDeliveryLog.ts — outbound on_<action> delivery attempts
// ─────────────────────────────────────────────────────────────
const CallbackDeliveryLogSchema = new Schema(
  {
    transaction_id: { type: String, required: true, index: true },
    message_id: { type: String, required: true }, // new id per callback (esp. per search page)
    action: { type: String, required: true },       // on_search|on_select|on_init|on_confirm|on_status
    bap_uri: { type: String, required: true },
    page: { current: Number, max: Number },          // for on_search pagination
    attempt: { type: Number, default: 0 },
    status: { type: String, enum: ["PENDING", "SENT", "ACKED", "FAILED", "DEAD"], default: "PENDING" },
    last_error: String,
    response_snapshot: Schema.Types.Mixed,
  },
  { timestamps: true }
);
CallbackDeliveryLogSchema.index({ status: 1, updatedAt: 1 });
CallbackDeliveryLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 14 }); // 14-day TTL
export const CallbackDeliveryLog = model("CallbackDeliveryLog", CallbackDeliveryLogSchema);
```

### Index rationale (quick table)

| Collection | Index | Why |
|---|---|---|
| `items` | `{category_ids:1, city_codes:1, status:1}` | Every `search` hits exactly this shape of filter — this is the money index (only `status:"PUBLISHED"` is ever queried live) |
| `items` | `{provider_id:1, item_id:1}` unique | Point lookups during select/init/confirm to re-verify price/availability |
| `items` | `{parent_item_id:1}` | Grouping direct children under a parent when assembling `on_search`/`on_select` |
| `items` | `{ancestors:1}` | Pull a matched leaf's full breadcrumb chain (up to 3 `GROUP` ancestors) in one query; also powers the CMS's "fetch whole subtree" call |
| `items` | `{provider_id:1, item_level:1, status:1}` | CMS tree/list views filtered by depth and publish state |
| `orders` | `{transaction_id:1}` unique | Natural key for the whole select→status flow — every write is an upsert by this |
| `orders` | `{order_id:1}` unique sparse | `status` calls only carry `order_id`, not `transaction_id` |
| `orders` | `{"payments.params.transaction_id":1}` | Reconciliation against payment gateway webhooks |
| `request_logs` | `{transaction_id:1, message_id:1}` unique | THE idempotency guarantee — duplicate deliveries from BAP (network retries) are rejected at the DB level, not just app logic |
| `callback_delivery_log` | `{status:1, updatedAt:1}` | Sweeper job scans this to find `FAILED` callbacks eligible for retry |

---

## 5. Queue & Worker Design (BullMQ)

```ts
// queues/index.ts
import { Queue } from "bullmq";
const connection = { host: process.env.REDIS_HOST, port: 6379 };

export const searchQueue   = new Queue("search",   { connection });
export const selectQueue   = new Queue("select",   { connection });
export const initQueue     = new Queue("init",     { connection });
export const confirmQueue  = new Queue("confirm",  { connection });
export const statusQueue   = new Queue("status",   { connection });
export const callbackQueue = new Queue("callback-dispatch", { connection });
```

| Queue | Concurrency | Priority | Retry policy | Notes |
|---|---|---|---|---|
| `search` | High (e.g. 50 per worker pod, scale pods horizontally) | Low | 2 attempts, no backoff needed (cache absorbs re-tries) | CPU/IO heavy Mongo aggregation; safe to shed load (return NACK upstream) under extreme burst |
| `select` | Moderate (e.g. 10) | High | 3 attempts, backoff 1s/3s/9s | Must check `form_submissions` state |
| `init` | Moderate | High | 3 attempts | Requires existing `orders` doc — fail fast if missing |
| `confirm` | **Low concurrency, strict** (e.g. 5) | **Highest** | 5 attempts, backoff 2s/5s/10s/20s/40s | Payment-adjacent; never silently drop — alert on final failure |
| `status` | High (read-mostly) | Medium | 2 attempts | Cheap point read by `order_id` |
| `callback-dispatch` | High | dynamic (mirrors source action's priority) | 5 attempts, exponential backoff capped at `context.ttl` window, then DLQ | Single place that owns the HTTP POST to `bap_uri`, signing, and delivery logging |

**Separate worker processes, not just separate BullMQ workers in one Node process.** Run `worker-order-flow`
(select/init/confirm/status) and `worker-search` as distinct deployables (distinct pm2 apps / k8s deployments) so
a memory/CPU spike in search processing can never starve order-flow workers of event-loop time or DB connection
pool slots — this is exactly the failure mode to avoid (echoing the connection-pool-exhaustion class of bug: give
each worker pool its **own** Mongoose connection with its own `maxPoolSize`, don't share one global pool across
both).

**Idempotency at the queue boundary too:** job id for BullMQ = `${transaction_id}_${message_id}` so even if the
ingestion API somehow enqueues the same request twice (e.g. a retried HTTP call before the DB idempotency check
committed), BullMQ's `jobId` uniqueness silently no-ops the duplicate `add()`.

**Callback dispatcher retry logic (pseudocode):**
```
async function dispatchCallback(job):
  log = CallbackDeliveryLog.findByIdAndUpdate(..., { $inc: { attempt: 1 }, status: "PENDING" })
  ttlDeadline = job.data.context.timestamp + parseISODuration(job.data.context.ttl)
  if now() > ttlDeadline:
    mark log DEAD; alert; return   // don't bother sending, buyer has already timed the txn out

  try:
    res = await http.post(`${bap_uri}/on_${action}`, signedPayload, { timeout: 5000 })
    mark log SENT/ACKED
  catch (err):
    mark log FAILED, last_error = err.message
    if attempt < maxAttempts:
      throw err  // BullMQ requeues with backoff
    else:
      mark log DEAD
      alert()    // page/notify — this callback needs manual intervention
```

---

## 6. Idempotency & Deduplication

Three layers, cheapest-first:

1. **Redis `SETNX`** on `req:{transaction_id}:{message_id}` with TTL = `context.ttl` (fast rejection of immediate
   duplicate HTTP retries within the same request window, before touching Mongo).
2. **BullMQ `jobId`** uniqueness (`{transaction_id}:{message_id}`) — protects the queue from double-enqueue.
3. **Mongo unique index** on `request_logs.{transaction_id, message_id}` — the ultimate source of truth; if a
   duplicate somehow slips past 1 & 2 (e.g. worker crash-restart mid-processing), the insert fails, worker
   short-circuits and just re-sends the *already computed* response instead of recomputing (idempotent replay).

---

## 7. Rate Limiting & Abuse Protection

- Redis token-bucket per `bap_id` (e.g. via `ioredis` + a Lua script, or a library like `rate-limiter-flexible`)
  at the ingestion layer, **before** signature verification (cheapest check first) — e.g. 20 req/sec/BAP sustained,
  burst 50.
- Separate, generous limits for `search` vs strict limits for `confirm` (a `confirm` flood is more suspicious/
  costly than a `search` flood).
- Any BAP exceeding limits gets a NACK with a Beckn `error.code` (protocol has standard error codes for
  rate-limiting), not a silent drop — buyers should be able to back off correctly.

---

## 8. Caching Strategy (Redis)

| What | Key | TTL | Why |
|---|---|---|---|
| Assembled `on_search` page payloads | `hash(category+city+dateRange)` | 60s | Same/near-identical searches are extremely common; skip Mongo entirely |
| Item availability snapshot | `item:{provider_id}:{item_id}` | 10s | `select`/`init` re-validate price/availability without hitting Mongo every time |
| Idempotency locks | `req:{transaction_id}:{message_id}` | = `context.ttl` | See §6 |
| Rate limit counters | `ratelimit:{bap_id}` | sliding window | See §7 |

---

## 9. Should we bring in Kafka / Zookeeper?

**Not on day one.** BullMQ + Redis comfortably handles very high request rates for a single-domain BPP (thousands
of req/min) as long as queues are properly isolated per action and workers scale horizontally. Introduce Kafka
**only** when you hit one of these concrete triggers:

- You need to fan the same inbound request out to **multiple independent downstream systems** beyond "process +
  callback" (e.g. also stream every request to a fraud-detection pipeline, a data lake, and an internal
  analytics service) — Kafka's pub/sub-with-multiple-consumer-groups model fits that, BullMQ's single-consumer
  job model doesn't.
- Ingestion burst rate regularly exceeds what a single Redis instance can buffer safely, and you want a durable,
  replayable ingestion log **decoupled** from processing capacity (Kafka topic `ondc.requests.raw` in front of the
  existing ingestion API, a consumer group writes to `request_logs` + enqueues BullMQ jobs — this is a additive
  change, not a rewrite).

Don't add Zookeeper/Kafka speculatively — it's real operational overhead (a new stateful system to run, monitor,
and reason about) for a problem BullMQ+Redis+horizontal-worker-scaling solves first.

---

## 10. Suggested Project Structure

```
seller-server/
├── src/
│   ├── api/
│   │   ├── routes/            (search.ts, select.ts, init.ts, confirm.ts, status.ts)
│   │   ├── middlewares/       (auth.ts, validateSchema.ts, idempotency.ts, rateLimit.ts)
│   │   └── server.ts
│   ├── schemas/                (zod schemas per action request/response)
│   ├── queues/                 (queue definitions, per-queue worker files)
│   │   ├── workers/
│   │   │   ├── search.worker.ts
│   │   │   ├── select.worker.ts
│   │   │   ├── init.worker.ts
│   │   │   ├── confirm.worker.ts
│   │   │   ├── status.worker.ts
│   │   │   └── callback.worker.ts
│   ├── services/
│   │   ├── catalog.service.ts   (search query + chunking logic)
│   │   ├── order.service.ts     (select/init/confirm/status business logic)
│   │   ├── form.service.ts      (xinput form lifecycle)
│   │   ├── payment.service.ts
│   │   └── callback.service.ts  (signing + HTTP dispatch)
│   ├── models/                  (Mongoose schemas, §4)
│   ├── config/                  (db.ts, redis.ts, env.ts)
│   └── utils/                   (beckn-signature.ts, iso8601.ts, logger.ts)
├── worker-order-flow.ts         (entrypoint: select+init+confirm+status workers)
├── worker-search.ts             (entrypoint: search worker, scaled independently)
├── worker-callback.ts           (entrypoint: callback dispatcher, scaled independently)
└── index.ts                     (ingestion API entrypoint)
```

Three independently-scalable deployables from one codebase: **API**, **order-flow workers**, **search workers**
(+ callback workers can live with either, but isolating them is cleaner once volume grows).

---

## 11. Ownership Boundary (for parallel development — seller-side agent vs CMS agent)

This document and the companion **CMS Tool System Design** doc share one MongoDB and one `Item` collection.
To let two agents work in parallel without stepping on each other:

**This doc / seller-side agent owns:**
- Routes: `/search`, `/select`, `/init`, `/confirm`, `/status` (and their `on_*` callback dispatch)
- Workers: `search`, `select`, `init`, `confirm`, `status`, `callback-dispatch`
- Models it **writes**: `Order`, `RequestLog`, `CallbackDeliveryLog`, `FormSubmission` (the *runtime* one —
  a buyer's in-progress form fill against a `transaction_id`, not the CMS's reusable form template)
- Models it **reads only**: `Provider`, `Category`, `Location`, `Fulfillment`, `Item` — never writes catalog
  data, never changes `status`/`node_type`/`ancestors`/`item_level` on an `Item`

**CMS doc / CMS agent owns:**
- Routes: everything under `/cms/*`
- Models it **writes**: `Provider`, `Category`, `Location`, `Fulfillment`, `Item` (including hierarchy fields
  `item_level`/`ancestors`/`node_type`/`status`), and a CMS-only `FormTemplate` collection (form authoring —
  distinct from the runtime `FormSubmission` above)
- Never touches `Order`, `RequestLog`, or `CallbackDeliveryLog`

**Shared, frozen contract (don't change without updating both docs):**
- The `Item` schema in §4 of this doc, including the hierarchy fields, is the single source of truth — the
  CMS doc extends it but doesn't redefine it separately.
- `status: "PUBLISHED"` is the only thing that makes an item eligible for `search` to match on.
- `node_type: "SELLABLE"` is the only thing `search`/`select` treat as bookable; `"GROUP"` nodes are
  breadcrumb-only and never appear in a `select` request's `items[]`.
- Max hierarchy depth is 3 (`item_level` 0–3) — enforced on the CMS write path, relied upon (but not
  re-validated) by the seller-side read path.

## 12. Non-Functional Checklist

- [ ] Every inbound request logged to `request_logs` before ACK/NACK is even sent (audit trail survives crashes)
- [ ] Idempotency enforced at Redis + BullMQ + Mongo layer (3 layers, see §6)
- [ ] `select/init/confirm/status` run on physically separate workers/connection pools from `search`
- [ ] `on_search` payloads chunked under a byte-size cap, dispatched sequentially with pagination tags
- [ ] Callback dispatch respects `context.ttl` — never sends a stale response after the buyer has timed out
- [ ] Callback delivery retried with backoff, dead-lettered + alerted after exhaustion
- [ ] Rate limiting per `bap_id`, tuned per action (loose for `search`, strict for `confirm`)
- [ ] Mongo indexes match the actual query shapes used by `search` and by `order_id`/`transaction_id` lookups
- [ ] Separate Mongoose connections (own `maxPoolSize`) per worker pool to prevent cross-flow pool exhaustion
- [ ] Structured logging with `transaction_id`/`message_id` on every log line for cross-service traceability
