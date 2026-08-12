export function definedRecord(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}
export function cloneJson(value) {
    if (value === undefined)
        return value;
    return JSON.parse(JSON.stringify(value));
}
export function byteSize(value) {
    return Buffer.byteLength(JSON.stringify(value), "utf8");
}
export function uniq(values) {
    return [...new Set(values)];
}
