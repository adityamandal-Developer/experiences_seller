import { createHash, randomUUID } from "node:crypto";
import { Order } from "../models/index.js";
import { attachOrConfirmXinput } from "./form.service.js";
import { getCatalogItems, getItemsWithAncestors, getProviderBundle, makeQuote, protocolItem, selectedItems } from "./catalog.service.js";
import { verifyPayment } from "./payment.service.js";
import { cloneJson, definedRecord } from "../utils/object.js";

type JsonRecord = Record<string, unknown>;

function record(value: unknown): JsonRecord {
  return definedRecord(value) ? (value as JsonRecord) : {};
}

function records(value: unknown): JsonRecord[] {
  return Array.isArray(value) ? value.filter(definedRecord).map((entry) => entry as JsonRecord) : [];
}

function providerId(order: JsonRecord): string {
  const id = record(order.provider).id;
  if (typeof id !== "string" || !id) throw new Error("message.order.provider.id is required");
  return id;
}

function selectedIds(order: JsonRecord): string[] {
  const ids = selectedItems(order).map((item) => item.id).filter((id): id is string => typeof id === "string");
  if (!ids.length) throw new Error("message.order.items must contain at least one item id");
  return ids;
}

function withoutProviderFulfillments(provider: JsonRecord): { provider: JsonRecord; fulfillments: JsonRecord[] } {
  const providerCopy = cloneJson(provider);
  const fulfillments = records(providerCopy.fulfillments);
  delete providerCopy.fulfillments;
  return { provider: providerCopy, fulfillments };
}

function combinedTerms(items: JsonRecord[], field: "cancellation_terms" | "replacement_terms"): JsonRecord[] {
  return items.flatMap((item) => records(item[field]));
}

function toStoredItems(items: JsonRecord[]): JsonRecord[] {
  return items.map((item) => ({
    item_id: item.id,
    parent_item_id: item.parent_item_id,
    quantity: cloneJson(record(item.quantity)),
    add_ons: records(item.add_ons).map((addOn) => ({ add_on_id: addOn.id, quantity: cloneJson(record(addOn.quantity)) })),
    ...(definedRecord(item.xinput) ? { xinput: cloneJson(item.xinput) } : {})
  }));
}

function toStoredFulfillments(fulfillments: JsonRecord[]): JsonRecord[] {
  return fulfillments.map((fulfillment) => ({
    fulfillment_id: fulfillment.id,
    type: fulfillment.type,
    state: cloneJson(record(fulfillment.state)),
    stops: records(fulfillment.stops).map((stop) => {
      const { id, ...storedStop } = stop;
      return { ...cloneJson(storedStop), stop_id: id };
    }),
    agent: cloneJson(fulfillment.agent),
    vehicle: cloneJson(fulfillment.vehicle)
  }));
}

function toStoredPayments(payments: JsonRecord[]): JsonRecord[] {
  return payments.map((payment) => ({
    payment_id: payment.id,
    collected_by: payment.collected_by,
    status: payment.status,
    type: payment.type,
    params: cloneJson(record(payment.params))
  }));
}

async function buildSelectionOrder(transactionId: string, requestedOrder: JsonRecord): Promise<{ order: JsonRecord; providerId: string }> {
  const requestedProviderId = providerId(requestedOrder);
  const requestedItems = selectedItems(requestedOrder);
  const ids = selectedIds(requestedOrder);
  const sellableItems = await getCatalogItems(ids, requestedProviderId);
  if (sellableItems.length !== ids.length || sellableItems.some((item) => item.node_type !== "SELLABLE")) {
    throw new Error("One or more selected items are unavailable");
  }

  const selectedById = new Map(requestedItems.map((item) => [String(item.id), item]));
  const hierarchyItems = await getItemsWithAncestors(sellableItems);
  const catalogById = new Map(sellableItems.map((item) => [String(item.item_id), item]));
  const protocolItems: JsonRecord[] = [];
  for (const catalogItem of hierarchyItems) {
    const itemId = String(catalogItem.item_id);
    const requestedItem = selectedById.get(itemId);
    const merged = { ...protocolItem(catalogItem), ...(requestedItem ? cloneJson(requestedItem) : {}) };
    protocolItems.push(requestedItem ? await attachOrConfirmXinput(transactionId, merged, catalogItem) : merged);
  }

  const providerBundle = await getProviderBundle(requestedProviderId, hierarchyItems);
  const { provider, fulfillments } = withoutProviderFulfillments(providerBundle);
  const requestedFulfillments = records(requestedOrder.fulfillments);
  const fulfillmentById = new Map(requestedFulfillments.map((fulfillment) => [String(fulfillment.id), fulfillment]));
  const orderFulfillments = fulfillments.map((fulfillment) => ({ ...fulfillment, ...(fulfillmentById.get(String(fulfillment.id)) ?? {}) }));
  const requestedSelectedItems = protocolItems.filter((item) => selectedById.has(String(item.id)));
  return {
    providerId: requestedProviderId,
    order: {
      provider,
      items: protocolItems,
      fulfillments: orderFulfillments,
      quote: makeQuote(requestedSelectedItems, catalogById),
      cancellation_terms: combinedTerms(sellableItems, "cancellation_terms"),
      replacement_terms: combinedTerms(sellableItems, "replacement_terms")
    }
  };
}

export async function selectOrder(input: { transactionId: string; bapId: string; bapUri: string; messageId: string; order: JsonRecord }): Promise<JsonRecord> {
  const selection = await buildSelectionOrder(input.transactionId, input.order);
  const requested = selectedItems(input.order);
  const selected = records(selection.order.items).filter((item) => requested.some((requestedItem) => requestedItem.id === item.id));
  await Order.findOneAndUpdate(
    { transaction_id: input.transactionId },
    {
      $set: {
        bap_id: input.bapId,
        bap_uri: input.bapUri,
        provider_id: selection.providerId,
        status: "DRAFT",
        items: toStoredItems(selected),
        fulfillments: toStoredFulfillments(records(selection.order.fulfillments)),
        quote: cloneJson(record(selection.order.quote)),
        cancellation_terms: cloneJson(selection.order.cancellation_terms),
        replacement_terms: cloneJson(selection.order.replacement_terms),
        provider_snapshot: cloneJson(selection.order.provider),
        order_snapshot: cloneJson(selection.order),
        last_action: "select",
        last_message_id: input.messageId
      }
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  return selection.order;
}

function mergeOrderSnapshot(snapshot: JsonRecord, requestOrder: JsonRecord): JsonRecord {
  const result = cloneJson(snapshot);
  for (const key of ["billing", "payments", "tags", "fulfillments", "items"] as const) {
    if (requestOrder[key] !== undefined) result[key] = cloneJson(requestOrder[key]);
  }
  return result;
}

async function loadOrder(transactionId: string): Promise<JsonRecord> {
  const order = (await Order.findOne({ transaction_id: transactionId }).lean()) as JsonRecord | null;
  if (!order) throw new Error("Order was not found for this transaction");
  const snapshot = record(order.order_snapshot);
  if (!Object.keys(snapshot).length) throw new Error("Order has no protocol snapshot");
  return order;
}

export async function initOrder(input: { transactionId: string; messageId: string; order: JsonRecord }): Promise<JsonRecord> {
  const stored = await loadOrder(input.transactionId);
  const snapshot = mergeOrderSnapshot(record(stored.order_snapshot), input.order);
  await Order.findOneAndUpdate(
    { transaction_id: input.transactionId },
    {
      $set: {
        status: "INITIALIZED",
        billing: cloneJson(record(snapshot.billing)),
        payments: toStoredPayments(records(snapshot.payments)),
        tags: cloneJson(snapshot.tags),
        fulfillments: toStoredFulfillments(records(snapshot.fulfillments)),
        order_snapshot: snapshot,
        last_action: "init",
        last_message_id: input.messageId
      }
    }
  );
  return snapshot;
}

function makeOrderId(transactionId: string): string {
  return `ORD-${createHash("sha256").update(transactionId).digest("hex").slice(0, 12).toUpperCase()}`;
}

function confirmFulfillments(fulfillments: JsonRecord[]): JsonRecord[] {
  const validTo = new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString();
  return fulfillments.map((fulfillment) => ({
    ...cloneJson(fulfillment),
    state: { descriptor: { code: "CONFIRMED" } },
    stops: records(fulfillment.stops).map((stop) =>
      stop.type === "START"
        ? { ...cloneJson(stop), authorization: { type: "QR", token: randomUUID(), valid_to: validTo, status: "UNCLAIMED" } }
        : cloneJson(stop)
    )
  }));
}

export async function confirmOrder(input: { transactionId: string; messageId: string; order: JsonRecord }): Promise<JsonRecord> {
  const stored = await loadOrder(input.transactionId);
  const payment = await verifyPayment();
  if (!payment.verified) throw new Error(payment.reason ?? "Payment verification failed");
  const snapshot = mergeOrderSnapshot(record(stored.order_snapshot), input.order);
  const orderId = typeof stored.order_id === "string" ? stored.order_id : makeOrderId(input.transactionId);
  snapshot.id = orderId;
  snapshot.fulfillments = confirmFulfillments(records(snapshot.fulfillments));
  const quote = record(snapshot.quote);
  snapshot.payments = records(snapshot.payments).map((entry) => ({
    ...cloneJson(entry),
    status: "PAID",
    params: { ...record(entry.params), transaction_id: input.transactionId, amount: record(quote.price).value, currency: record(quote.price).currency }
  }));
  await Order.findOneAndUpdate(
    { transaction_id: input.transactionId },
    {
      $set: {
        order_id: orderId,
        status: "ACTIVE",
        fulfillments: toStoredFulfillments(records(snapshot.fulfillments)),
        payments: toStoredPayments(records(snapshot.payments)),
        order_snapshot: snapshot,
        last_action: "confirm",
        last_message_id: input.messageId
      }
    }
  );
  return snapshot;
}

export async function statusOrder(orderId: string): Promise<JsonRecord> {
  const stored = (await Order.findOne({ order_id: orderId }).lean()) as JsonRecord | null;
  if (!stored) throw new Error("Order was not found");
  return cloneJson(record(stored.order_snapshot));
}
