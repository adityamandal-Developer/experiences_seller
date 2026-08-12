import { randomUUID } from "node:crypto";
import { FormSubmission } from "../models/index.js";
import { cloneJson } from "../utils/object.js";
export function itemRequiresAdditionalDetails(item) {
    if (item.requires_additional_details === true)
        return true;
    const tags = Array.isArray(item.tags) ? item.tags : [];
    return tags.some((tag) => {
        if (!tag || typeof tag !== "object")
            return false;
        const descriptor = tag.descriptor;
        const code = descriptor && typeof descriptor === "object" ? descriptor.code : undefined;
        if (code !== "FARE_POLICY")
            return false;
        const list = tag.list;
        if (!Array.isArray(list))
            return false;
        return list.some((entry) => {
            if (!entry || typeof entry !== "object")
                return false;
            const entryRecord = entry;
            const entryDescriptor = entryRecord.descriptor;
            const entryCode = entryDescriptor && typeof entryDescriptor === "object" ? entryDescriptor.code : undefined;
            return entryCode === "ADDITIONAL_DETAILS_REQUIRED" && entryRecord.value === "TRUE";
        });
    });
}
export async function attachOrConfirmXinput(transactionId, item, catalogItem) {
    const responseItem = cloneJson(item);
    const catalogXinput = catalogItem.xinput;
    const formId = catalogXinput?.form?.id ?? responseItem.xinput?.form?.id;
    if (!itemRequiresAdditionalDetails(catalogItem) || !formId || !responseItem.id) {
        return responseItem;
    }
    const submittedId = responseItem.xinput?.form_response?.submission_id;
    if (submittedId) {
        await FormSubmission.findOneAndUpdate({ transaction_id: transactionId, item_id: responseItem.id }, {
            $set: {
                form_id: formId,
                submission_id: submittedId,
                status: "SUCCESS"
            }
        }, { upsert: true });
        responseItem.xinput = {
            form: { id: formId },
            form_response: { status: "SUCCESS", submission_id: submittedId }
        };
        return responseItem;
    }
    await FormSubmission.findOneAndUpdate({ transaction_id: transactionId, item_id: responseItem.id }, {
        $setOnInsert: {
            form_id: formId,
            submission_id: randomUUID(),
            status: "PENDING"
        }
    }, { upsert: true });
    responseItem.xinput = catalogXinput;
    return responseItem;
}
