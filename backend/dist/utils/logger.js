function write(level, message, context = {}) {
    const entry = {
        level,
        message,
        time: new Date().toISOString(),
        ...context
    };
    const line = JSON.stringify(entry);
    if (level === "error") {
        console.error(line);
        return;
    }
    if (level === "warn") {
        console.warn(line);
        return;
    }
    console.log(line);
}
export const logger = {
    debug: (message, context) => write("debug", message, context),
    info: (message, context) => write("info", message, context),
    warn: (message, context) => write("warn", message, context),
    error: (message, context) => write("error", message, context)
};
