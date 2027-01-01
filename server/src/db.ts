import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";

let memoryServer: MongoMemoryServer | null = null;

export async function connectDb(uri: string): Promise<void> {
  mongoose.set("strictQuery", true);
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 15000 });
}

export async function disconnectDb(): Promise<void> {
  await mongoose.disconnect();
}

/** Start a temporary in-memory MongoDB for local development without a database install. */
export async function startMemoryDb(): Promise<string> {
  memoryServer = await MongoMemoryServer.create({
    instance: { dbName: "pulseboard" },
  });
  return memoryServer.getUri("pulseboard");
}

export async function stopMemoryDb(): Promise<void> {
  if (memoryServer) {
    await memoryServer.stop();
    memoryServer = null;
  }
}
