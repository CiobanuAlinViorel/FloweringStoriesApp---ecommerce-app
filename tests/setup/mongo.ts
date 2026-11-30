// Integration-test setup: real MongoDB in memory, fresh state for every test.
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { afterAll, afterEach, beforeAll } from 'vitest';
// Applies the global mongoose settings (sanitizeFilter) exactly as in production.
import '@/lib/mongodb';

// Top-level await: start Mongo before any test file is imported, because
// lib/mongodb.ts reads MONGO_URI when connectToDatabase() is called.
const mongo = await MongoMemoryServer.create();
process.env.MONGO_URI = mongo.getUri();

beforeAll(async () => {
  await mongoose.connect(mongo.getUri());
});

afterEach(async () => {
  const collections = await mongoose.connection.db?.collections();
  for (const collection of collections ?? []) {
    await collection.deleteMany({});
  }
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});
