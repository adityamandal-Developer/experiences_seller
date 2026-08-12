import { Category, Fulfillment, Item, Location, Provider } from "../models/index.js";
import { cloneJson, definedRecord, uniq } from "../utils/object.js";

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord {
  return definedRecord(value) ? (value as JsonRecord) : {};
}

function arrayOfRecords(value: unknown): JsonRecord[] {
  return Array.isArray(value) ? value.filter(definedRecord).map((entry) => entry as JsonRecord) : [];
}

function priceValue(value: unknown): number {
  const numberValue = Number(value);
  return Number.isFinite(numberValue) ? numberValue : 0;
}

export function protocolItem(item: JsonRecord): JsonRecord {
  const {
    _id,
    createdAt,
    updatedAt,
    item_id,
    provider_id,
    parent_item_id,
    node_type,
    item_level,
    ancestors,
    validity_window,
    requires_additional_details,
    status,
    ...protocol
  } = item;
  void _id;
  void createdAt;
  void updatedAt;
  void provider_id;
  void node_type;
  void item_level;
  void ancestors;
  void validity_window;
  void requires_additional_details;
  void status;
  const price = asRecord(protocol.price);
  const addOns = arrayOfRecords(protocol.add_ons).map((addOn) => {
    const { add_on_id, price: addOnPrice, ...addOnProtocol } = addOn;
    const normalizedPrice = asRecord(addOnPrice);
    return {
      id: add_on_id,
      ...cloneJson(addOnProtocol),
      ...(Object.keys(normalizedPrice).length
        ? { price: { ...normalizedPrice, ...(normalizedPrice.value !== undefined ? { value: String(normalizedPrice.value) } : {}) } }
        : {})
    };
  });
  return {
    id: item_id,
    ...(parent_item_id ? { parent_item_id } : {}),
    ...cloneJson(protocol),
    ...(Object.keys(price).length ? { price: { ...price, ...(price.value !== undefined ? { value: String(price.value) } : {}) } } : {}),
    ...(addOns.length ? { add_ons: addOns } : {})
  };
}

function protocolProvider(provider: JsonRecord, categories: JsonRecord[], locations: JsonRecord[], fulfillments: JsonRecord[]): JsonRecord {
  const { _id, createdAt, updatedAt, provider_id, active, ...protocol } = provider;
  void _id;
  void createdAt;
  void updatedAt;
  void active;
  return {
    id: provider_id,
    ...cloneJson(protocol),
    ...(categories.length ? { categories } : {}),
    ...(locations.length ? { locations } : {}),
    ...(fulfillments.length ? { fulfillments } : {})
  };
}

function protocolCategory(category: JsonRecord): JsonRecord {
  const { _id, createdAt, updatedAt, category_id, provider_id, parent_category_id, ...protocol } = category;
  void _id;
  void createdAt;
  void updatedAt;
  void provider_id;
  return { id: category_id, ...(parent_category_id ? { parent_category_id } : {}), ...cloneJson(protocol) };
}

function protocolLocation(location: JsonRecord): JsonRecord {
  const { _id, createdAt, updatedAt, location_id, provider_id, city_code, ...protocol } = location;
  void _id;
  void createdAt;
  void updatedAt;
  void provider_id;
  return { id: location_id, ...cloneJson(protocol), city: { code: city_code } };
}

export function protocolFulfillment(fulfillment: JsonRecord): JsonRecord {
  const { _id, createdAt, updatedAt, fulfillment_id, provider_id, stops, ...protocol } = fulfillment;
  void _id;
  void createdAt;
  void updatedAt;
  void provider_id;
  return {
    id: fulfillment_id,
    ...cloneJson(protocol),
    ...(Array.isArray(stops)
      ? {
        stops: stops.map((stop) => {
          const source = asRecord(stop);
          const { stop_id, ...stopProtocol } = source;
          return { id: stop_id, ...cloneJson(stopProtocol) };
        })
      }
      : {})
  };
}

export async function getCatalogItems(itemIds: string[], providerId?: string): Promise<JsonRecord[]> {
  if (!itemIds.length) return [];
  const query: JsonRecord = { item_id: { $in: itemIds }, status: "PUBLISHED" };
  if (providerId) query.provider_id = providerId;
  return (await Item.find(query).lean()) as JsonRecord[];
}

export async function getItemsWithAncestors(items: JsonRecord[]): Promise<JsonRecord[]> {
  const ids = uniq(
    items.flatMap((item) => [String(item.item_id), ...((Array.isArray(item.ancestors) ? item.ancestors : []) as string[])])
  );
  const allItems = await getCatalogItems(ids);
  const byId = new Map(allItems.map((item) => [String(item.item_id), item]));
  return ids
    .map((id) => byId.get(id))
    .filter((item): item is JsonRecord => item !== undefined)
    .sort((left, right) => Number(left.item_level) - Number(right.item_level) || String(left.item_id).localeCompare(String(right.item_id)));
}

export async function getProviderBundle(providerId: string, items: JsonRecord[]): Promise<JsonRecord> {
  const provider = (await Provider.findOne({ provider_id: providerId, active: true }).lean()) as JsonRecord | null;
  if (!provider) throw new Error(`Provider ${providerId} is unavailable`);

  const categoryIds = uniq(items.flatMap((item) => (Array.isArray(item.category_ids) ? item.category_ids : []) as string[]));
  const locationIds = uniq(items.flatMap((item) => (Array.isArray(item.location_ids) ? item.location_ids : []) as string[]));
  const fulfillmentIds = uniq(items.flatMap((item) => (Array.isArray(item.fulfillment_ids) ? item.fulfillment_ids : []) as string[]));
  const [categories, locations, fulfillments] = await Promise.all([
    Category.find({ provider_id: providerId, category_id: { $in: categoryIds } }).lean(),
    Location.find({ provider_id: providerId, location_id: { $in: locationIds } }).lean(),
    Fulfillment.find({ provider_id: providerId, fulfillment_id: { $in: fulfillmentIds } }).lean()
  ]);
  return protocolProvider(
    provider,
    (categories as JsonRecord[]).map(protocolCategory),
    (locations as JsonRecord[]).map(protocolLocation),
    (fulfillments as JsonRecord[]).map(protocolFulfillment)
  );
}

export interface CatalogSearchIntent {
  providerId?: string;
  itemIds: string[];
  categoryIds: string[];
  categoryCodes: string[];
  cityCode?: string;
  query?: string;
  startAt?: Date;
  endAt?: Date;
}

export function extractSearchIntent(message: JsonRecord): CatalogSearchIntent {
  const intent = asRecord(message.intent);
  const provider = asRecord(intent.provider);
  const item = asRecord(intent.item);
  const category = asRecord(intent.category);
  const fulfillment = asRecord(intent.fulfillment);
  const startStop = arrayOfRecords(fulfillment.stops).find((stop) => stop.type === "START") ?? asRecord(fulfillment.start);
  const location = asRecord(startStop.location);
  const city = asRecord(location.city);
  const descriptor = asRecord(item.descriptor);
  const categoryDescriptor = asRecord(category.descriptor);
  const timeRange = asRecord(asRecord(startStop.time).range);
  const startAt = typeof timeRange.start === "string" && !Number.isNaN(Date.parse(timeRange.start)) ? new Date(timeRange.start) : undefined;
  const endAt = typeof timeRange.end === "string" && !Number.isNaN(Date.parse(timeRange.end)) ? new Date(timeRange.end) : undefined;
  return {
    providerId: typeof provider.id === "string" ? provider.id : undefined,
    itemIds: typeof item.id === "string" ? [item.id] : [],
    categoryIds: typeof category.id === "string" ? [category.id] : [],
    categoryCodes: typeof categoryDescriptor.code === "string" ? [categoryDescriptor.code] : [],
    cityCode: typeof city.code === "string" ? city.code : undefined,
    query: typeof descriptor.name === "string" ? descriptor.name : undefined,
    startAt,
    endAt
  };
}

export async function searchCatalog(intent: CatalogSearchIntent): Promise<JsonRecord[]> {
  const query: JsonRecord = { status: "PUBLISHED" };
  if (intent.providerId) query.provider_id = intent.providerId;
  if (intent.itemIds.length) query.item_id = { $in: intent.itemIds };
  if (intent.categoryIds.length) query.category_ids = { $in: intent.categoryIds };
  if (intent.categoryCodes.length) {
    const categories = await Category.find({ "descriptor.code": { $in: intent.categoryCodes } }).select({ provider_id: 1, category_id: 1 }).lean();
    const categoryClauses = (categories as JsonRecord[]).map((category) => ({
      provider_id: category.provider_id,
      category_ids: category.category_id
    }));
    if (!categoryClauses.length) return [];
    query.$or = categoryClauses;
  }
  if (intent.cityCode) query.city_codes = intent.cityCode;
  if (intent.query) query["descriptor.name"] = { $regex: intent.query, $options: "i" };
  if (intent.startAt) query["validity_window.end"] = { $gte: intent.startAt };
  if (intent.endAt) query["validity_window.start"] = { $lte: intent.endAt };
  return (await Item.find(query).sort({ provider_id: 1, item_level: 1, item_id: 1 }).lean()) as JsonRecord[];
}

export function selectedItems(order: JsonRecord): JsonRecord[] {
  return arrayOfRecords(order.items);
}

export function makeQuote(orderItems: JsonRecord[], catalogById: Map<string, JsonRecord>): JsonRecord {
  const breakup: JsonRecord[] = [];
  let total = 0;
  let currency = "INR";

  for (const orderItem of orderItems) {
    const itemId = typeof orderItem.id === "string" ? orderItem.id : "";
    const catalogItem = catalogById.get(itemId);
    if (!catalogItem) continue;
    const catalogPrice = asRecord(catalogItem.price);
    currency = typeof catalogPrice.currency === "string" ? catalogPrice.currency : currency;
    const selected = asRecord(asRecord(orderItem.quantity).selected);
    const count = Math.max(1, priceValue(selected.count));
    const amount = priceValue(catalogPrice.value) * count;
    total += amount;
    breakup.push({
      title: "BASE_FARE",
      item: { id: itemId, price: { currency, value: String(catalogPrice.value ?? 0) }, quantity: { selected: { count } } },
      price: { currency, value: String(amount) }
    });

    const addOns = arrayOfRecords(orderItem.add_ons);
    if (addOns.length) {
      const catalogAddOns = arrayOfRecords(catalogItem.add_ons);
      let addOnTotal = 0;
      for (const addOn of addOns) {
        const match = catalogAddOns.find((candidate) => candidate.add_on_id === addOn.id);
        if (!match) continue;
        const addOnCount = Math.max(1, priceValue(asRecord(asRecord(addOn.quantity).selected).count));
        addOnTotal += priceValue(asRecord(match.price).value) * addOnCount;
      }
      total += addOnTotal;
      breakup.push({ title: "ADD_ONS", item: { id: itemId, add_ons: cloneJson(addOns) }, price: { currency, value: String(addOnTotal) } });
    }
  }

  breakup.push({ title: "TAX", price: { currency, value: "0" } });
  return { breakup, price: { currency, value: String(total) } };
}
