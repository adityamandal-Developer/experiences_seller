import { callbackContext, errorEnvelope, protocolError } from "../utils/beckn.js";
import { byteSize, cloneJson, definedRecord } from "../utils/object.js";
import { env } from "../config/env.js";
import { extractSearchIntent, getItemsWithAncestors, getProviderBundle, protocolItem, searchCatalog } from "../services/catalog.service.js";
import { scheduleCallback } from "../services/callback.service.js";
import { confirmOrder, initOrder, selectOrder, statusOrder } from "../services/order.service.js";
import { markRequestDone, markRequestFailed, markRequestProcessing } from "../services/request-log.service.js";
import { cachedSearch } from "../services/search-cache.service.js";
function asRecord(value) {
    return definedRecord(value) ? value : {};
}
function records(value) {
    return Array.isArray(value) ? value.filter(definedRecord).map((entry) => entry) : [];
}
function paginate(entries, measure) {
    const pages = [];
    let page = [];
    for (const entry of entries) {
        const candidate = [...page, entry];
        if (page.length && (candidate.length > env.SEARCH_MAX_ITEMS_PER_PAGE || measure(candidate) > env.SEARCH_MAX_PAGE_BYTES)) {
            pages.push(page);
            page = [entry];
        }
        else {
            page = candidate;
        }
    }
    if (page.length || !pages.length)
        pages.push(page);
    return pages;
}
async function sendSearchCallbacks(data) {
    const intent = extractSearchIntent(data.message);
    const providerPages = await cachedSearch(intent, async () => {
        const matches = await searchCatalog(intent);
        const byProvider = new Map();
        for (const item of matches) {
            const providerId = String(item.provider_id);
            byProvider.set(providerId, [...(byProvider.get(providerId) ?? []), item]);
        }
        const results = [];
        for (const [providerId, providerItems] of byProvider) {
            const hierarchy = await getItemsWithAncestors(providerItems);
            const provider = await getProviderBundle(providerId, hierarchy);
            results.push({ ...provider, items: hierarchy.map(protocolItem) });
        }
        return results;
    });
    const chunkedProviders = providerPages.flatMap((provider) => {
        const { items, ...providerWithoutItems } = provider;
        return paginate(records(items), (itemPage) => byteSize({ message: { catalog: { providers: [{ ...providerWithoutItems, items: itemPage }] } } })).map((itemPage) => ({ ...providerWithoutItems, items: itemPage }));
    });
    const pages = paginate(chunkedProviders, (providers) => byteSize({ message: { catalog: { providers } } }));
    for (let index = 0; index < pages.length; index += 1) {
        const payload = {
            context: callbackContext(data.context, "on_search"),
            message: {
                catalog: {
                    providers: pages[index] ?? [],
                    tags: [
                        {
                            descriptor: { code: "PAGINATION" },
                            list: [
                                { descriptor: { code: "PAGE" }, value: String(index + 1) },
                                { descriptor: { code: "TOTAL_PAGES" }, value: String(pages.length) }
                            ]
                        }
                    ]
                }
            }
        };
        await scheduleCallback("on_search", payload);
    }
}
async function sendOrderCallback(data, action) {
    const requestOrder = asRecord(data.message.order);
    let order;
    if (action === "select") {
        order = await selectOrder({
            transactionId: data.context.transaction_id,
            bapId: data.context.bap_id,
            bapUri: data.context.bap_uri,
            messageId: data.context.message_id,
            order: requestOrder
        });
    }
    else if (action === "init") {
        order = await initOrder({ transactionId: data.context.transaction_id, messageId: data.context.message_id, order: requestOrder });
    }
    else if (action === "confirm") {
        order = await confirmOrder({ transactionId: data.context.transaction_id, messageId: data.context.message_id, order: requestOrder });
    }
    else {
        const orderId = typeof data.message.order_id === "string" ? data.message.order_id : "";
        order = await statusOrder(orderId);
    }
    const callbackAction = `on_${action}`;
    await scheduleCallback(callbackAction, {
        context: callbackContext(data.context, callbackAction),
        message: { order: cloneJson(order) }
    });
}
export async function processInbound(data) {
    await markRequestProcessing(data.requestLogId);
    try {
        if (data.action === "search")
            await sendSearchCallbacks(data);
        else
            await sendOrderCallback(data, data.action);
        await markRequestDone(data.requestLogId);
    }
    catch (error) {
        await markRequestFailed(data.requestLogId, error);
        const message = error instanceof Error ? error.message : "Internal processing error";
        const callbackAction = `on_${data.action}`;
        await scheduleCallback(callbackAction, errorEnvelope(data.context, callbackAction, protocolError("50000", message)));
    }
}
