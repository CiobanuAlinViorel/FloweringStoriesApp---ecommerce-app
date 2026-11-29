import mongoose from "mongoose";

type MongooseCache = {
    conn: typeof mongoose | null;
    promise: Promise<typeof mongoose> | null;
};

// Reuse the connection across hot reloads / serverless invocations.
const globalForMongoose = globalThis as typeof globalThis & { mongoose?: MongooseCache };
const cached: MongooseCache = globalForMongoose.mongoose ?? { conn: null, promise: null };
globalForMongoose.mongoose = cached;

async function connectToDatabase() {
    if (cached.conn) return cached.conn;

    // Read at call time (not import time) so importing this module never throws.
    const uri = process.env.MONGO_URI;
    if (!uri) {
        throw new Error("MONGO_URI is not defined. Set it in your .env file (see .env.example).");
    }

    if (!cached.promise) {
        cached.promise = mongoose.connect(uri, { bufferCommands: false });
    }

    try {
        cached.conn = await cached.promise;
    } catch (error) {
        // Let the next call retry instead of caching a rejected promise forever.
        cached.promise = null;
        throw error;
    }

    return cached.conn;
}

export default connectToDatabase;
