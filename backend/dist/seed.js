import { connectDefaultMongo, disconnectMongo } from "./config/db.js";
import { Category, Fulfillment, Item, Location, Provider } from "./models/index.js";
import { logger } from "./utils/logger.js";
const cityCode = "std:040";
const validityWindow = {
    start: new Date("2026-08-12T00:00:00+05:30"),
    end: new Date("2026-09-12T23:59:59+05:30")
};
function operatingTime(openingHour, closingHour) {
    const paddedOpen = String(openingHour).padStart(2, "0");
    const paddedClose = String(closingHour).padStart(2, "0");
    return [
        {
            label: "OPERATIONAL_HOURS",
            days: "1,2,3,4,5,6,7",
            range: {
                start: new Date(`2026-08-12T${paddedOpen}:00:00+05:30`),
                end: new Date(`2026-09-12T${paddedClose}:00:00+05:30`)
            }
        }
    ];
}
function ticket(input) {
    return {
        item_id: input.itemId,
        provider_id: input.providerId,
        parent_item_id: input.parentItemId,
        item_level: input.ancestors.length,
        ancestors: input.ancestors,
        node_type: "SELLABLE",
        descriptor: { name: input.name, code: "ADMISSION_TICKET" },
        category_ids: ["culture-heritage"],
        location_ids: [input.locationId],
        fulfillment_ids: [input.fulfillmentId],
        price: { currency: "INR", value: input.price },
        quantity: { minimum: { count: 1 }, maximum: { count: 10 }, available: { count: 500 } },
        time: { label: "SLOT", duration: input.duration },
        city_codes: [cityCode],
        validity_window: input.validityWindow || validityWindow,
        status: "PUBLISHED",
        created_by: "seed"
    };
}
function group(input) {
    return {
        item_id: input.itemId,
        provider_id: input.providerId,
        ...(input.parentItemId ? { parent_item_id: input.parentItemId } : {}),
        item_level: input.ancestors.length,
        ancestors: input.ancestors,
        node_type: "GROUP",
        descriptor: { name: input.name, code: "ABSTRACT" },
        category_ids: ["culture-heritage"],
        location_ids: [input.locationId],
        fulfillment_ids: [input.fulfillmentId],
        city_codes: [cityCode],
        validity_window: input.validityWindow || validityWindow,
        status: "PUBLISHED",
        created_by: "seed"
    };
}
const sites = [
    {
        providerId: "taj-mahal-mumbai",
        name: "Taj Mahal",
        locationId: "taj-mahal-location",
        fulfillmentId: "taj-mahal-visit",
        gps: "18.9220,72.8347",
        openingHour: 6,
        closingHour: 18,
        items: [
            ticket({
                itemId: "taj-mahal-entry-ticket",
                providerId: "taj-mahal-mumbai",
                parentItemId: "taj-mahal",
                ancestors: ["taj-mahal"],
                name: "Taj Mahal Entry Ticket",
                price: 200,
                fulfillmentId: "taj-mahal-visit",
                locationId: "taj-mahal-location",
                duration: "PT12H"
            }),
            group({
                itemId: "taj-mahal",
                providerId: "taj-mahal-mumbai",
                name: "Taj Mahal Admission",
                fulfillmentId: "taj-mahal-visit",
                locationId: "taj-mahal-location",
                ancestors: []
            })
        ]
    },
    {
        providerId: "gateway-of-india",
        name: "Gateway of India",
        locationId: "gateway-of-india-location",
        fulfillmentId: "gateway-of-india-visit",
        gps: "18.9220,72.8347",
        openingHour: 8,
        closingHour: 18,
        items: [
            ticket({
                itemId: "gateway-of-india-entry-ticket",
                providerId: "gateway-of-india",
                parentItemId: "gateway-of-india-admission",
                ancestors: ["gateway-of-india-admission"],
                name: "Gateway of India Entry Ticket",
                price: 150,
                fulfillmentId: "gateway-of-india-visit",
                locationId: "gateway-of-india-location",
                duration: "PT10H"
            }),
            group({
                itemId: "gateway-of-india-admission",
                providerId: "gateway-of-india",
                name: "Gateway of India Admission",
                fulfillmentId: "gateway-of-india-visit",
                locationId: "gateway-of-india-location",
                ancestors: []
            })
        ]
    },
    {
        providerId: "nehru-science-centre",
        name: "Nehru Science Centre",
        locationId: "nehru-science-centre-location",
        fulfillmentId: "nehru-science-centre-visit",
        gps: "18.9901,72.8198",
        openingHour: 12,
        closingHour: 17,
        items: [
            group({
                itemId: "science-centre",
                providerId: "nehru-science-centre",
                name: "Nehru Science Centre Tickets",
                fulfillmentId: "nehru-science-centre-visit",
                locationId: "nehru-science-centre-location",
                ancestors: []
            }),
            group({
                itemId: "science-garden-ticket",
                providerId: "nehru-science-centre",
                parentItemId: "science-centre",
                ancestors: ["science-centre"],
                name: "Science Garden Ticket (1 PM to 4 PM)",
                fulfillmentId: "nehru-science-centre-visit",
                locationId: "nehru-science-centre-location"
            }),
            ticket({
                itemId: "science-garden-adult",
                providerId: "nehru-science-centre",
                parentItemId: "science-garden-ticket",
                ancestors: ["science-centre", "science-garden-ticket"],
                name: "Science Garden Adult Ticket",
                price: 200,
                fulfillmentId: "nehru-science-centre-visit",
                locationId: "nehru-science-centre-location",
                duration: "PT3H"
            }),
            ticket({
                itemId: "science-garden-child",
                providerId: "nehru-science-centre",
                parentItemId: "science-garden-ticket",
                ancestors: ["science-centre", "science-garden-ticket"],
                name: "Science Garden Child Ticket",
                price: 200,
                fulfillmentId: "nehru-science-centre-visit",
                locationId: "nehru-science-centre-location",
                duration: "PT3H"
            }),
            group({
                itemId: "science-centre-entry-ticket",
                providerId: "nehru-science-centre",
                parentItemId: "science-centre",
                ancestors: ["science-centre"],
                name: "Science Centre Entry Ticket (12 PM to 5 PM)",
                fulfillmentId: "nehru-science-centre-visit",
                locationId: "nehru-science-centre-location"
            }),
            ticket({
                itemId: "science-centre-entry-adult",
                providerId: "nehru-science-centre",
                parentItemId: "science-centre-entry-ticket",
                ancestors: ["science-centre", "science-centre-entry-ticket"],
                name: "Science Centre Entry Adult Ticket",
                price: 300,
                fulfillmentId: "nehru-science-centre-visit",
                locationId: "nehru-science-centre-location",
                duration: "PT5H"
            }),
            ticket({
                itemId: "science-centre-entry-child",
                providerId: "nehru-science-centre",
                parentItemId: "science-centre-entry-ticket",
                ancestors: ["science-centre", "science-centre-entry-ticket"],
                name: "Science Centre Entry Child Ticket",
                price: 200,
                fulfillmentId: "nehru-science-centre-visit",
                locationId: "nehru-science-centre-location",
                duration: "PT5H"
            })
        ]
    },
    {
        providerId: "elephanta-caves-mumbai",
        name: "Elephanta Caves",
        locationId: "elephanta-caves-location",
        fulfillmentId: "elephanta-caves-visit",
        gps: "18.9633,72.9315",
        openingHour: 9,
        closingHour: 17,
        validityWindow: {
            start: new Date("2026-08-12T00:00:00+05:30"),
            end: new Date("2026-08-20T23:59:59+05:30")
        },
        items: [
            ticket({
                itemId: "elephanta-caves-entry-ticket",
                providerId: "elephanta-caves-mumbai",
                parentItemId: "elephanta-caves",
                ancestors: ["elephanta-caves"],
                name: "Elephanta Caves Entry Ticket",
                price: 250,
                fulfillmentId: "elephanta-caves-visit",
                locationId: "elephanta-caves-location",
                duration: "PT8H",
                validityWindow: {
                    start: new Date("2026-08-12T00:00:00+05:30"),
                    end: new Date("2026-08-20T23:59:59+05:30")
                }
            }),
            group({
                itemId: "elephanta-caves",
                providerId: "elephanta-caves-mumbai",
                name: "Elephanta Caves Admission",
                fulfillmentId: "elephanta-caves-visit",
                locationId: "elephanta-caves-location",
                ancestors: [],
                validityWindow: {
                    start: new Date("2026-08-12T00:00:00+05:30"),
                    end: new Date("2026-08-20T23:59:59+05:30")
                }
            })
        ]
    }
];
async function seedSite(site) {
    await Promise.all([
        Provider.updateOne({ provider_id: site.providerId }, {
            $set: {
                provider_id: site.providerId,
                descriptor: { name: site.name },
                payments: [{ collected_by: "BAP" }],
                time: { range: site.validityWindow || validityWindow },
                active: true
            }
        }, { upsert: true }),
        Category.updateOne({ provider_id: site.providerId, category_id: "culture-heritage" }, {
            $set: {
                provider_id: site.providerId,
                category_id: "culture-heritage",
                descriptor: { name: "Culture & Heritage", code: "CULTURE_HERITAGE" }
            }
        }, { upsert: true }),
        Location.updateOne({ provider_id: site.providerId, location_id: site.locationId }, {
            $set: {
                provider_id: site.providerId,
                location_id: site.locationId,
                gps: site.gps,
                city_code: cityCode,
                descriptor: { name: site.name, short_desc: `${site.name} visitor admission, valid from 12 August to 12 September 2026.` },
                rating: "4.5",
                time: operatingTime(site.openingHour, site.closingHour)
            }
        }, { upsert: true }),
        Fulfillment.updateOne({ provider_id: site.providerId, fulfillment_id: site.fulfillmentId }, {
            $set: {
                provider_id: site.providerId,
                fulfillment_id: site.fulfillmentId,
                type: "VISIT",
                stops: [
                    {
                        type: "START",
                        stop_id: "start",
                        time: { range: site.validityWindow || validityWindow }
                    },
                    {
                        type: "END",
                        stop_id: "end",
                        parent_stop_id: "start",
                        time: { duration: "PT5H" }
                    }
                ],
                vehicle: { category: "SITE" }
            }
        }, { upsert: true })
    ]);
    await Promise.all(site.items.map((item) => Item.updateOne({ provider_id: site.providerId, item_id: item.item_id }, { $set: item }, { upsert: true })));
}
async function main() {
    await connectDefaultMongo();
    await Promise.all(sites.map(seedSite));
    logger.info("catalog_seed_completed", {
        providers: sites.length,
        items: sites.reduce((count, site) => count + site.items.length, 0),
        cityCode,
        validFrom: validityWindow.start.toISOString(),
        validTo: validityWindow.end.toISOString()
    });
    await disconnectMongo();
}
main().catch(async (error) => {
    logger.error("catalog_seed_failed", { error: error instanceof Error ? error.message : String(error) });
    await disconnectMongo();
    process.exit(1);
});
