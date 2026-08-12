import mongoose, { Connection } from "mongoose";
import { env } from "./env.js";
import { logger } from "../utils/logger.js";

export async function connectDefaultMongo(): Promise<typeof mongoose> {
  mongoose.set("strictQuery", true);
  await mongoose.connect(env.MONGO_URI, {
    maxPoolSize: 20,
    serverSelectionTimeoutMS: 10_000
  });
  logger.info("mongodb connected", { pool: "api" });
  return mongoose;
}

export async function createWorkerMongoConnection(pool: "search" | "order" | "callback"): Promise<Connection> {
  const maxPoolSize = pool === "search" ? 30 : pool === "order" ? 10 : 15;
  const connection = await mongoose.createConnection(env.MONGO_URI, {
    maxPoolSize,
    serverSelectionTimeoutMS: 10_000
  }).asPromise();
  logger.info("mongodb connected", { pool, maxPoolSize });
  return connection;
}

export async function connectWorkerMongo(pool: "search" | "order" | "callback"): Promise<typeof mongoose> {
  const maxPoolSize = pool === "search" ? 30 : pool === "order" ? 10 : 15;
  mongoose.set("strictQuery", true);
  await mongoose.connect(env.MONGO_URI, { maxPoolSize, serverSelectionTimeoutMS: 10_000 });
  logger.info("mongodb connected", { pool, maxPoolSize });
  return mongoose;
}

export async function disconnectMongo(): Promise<void> {
  await mongoose.disconnect();
}
