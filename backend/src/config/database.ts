import mongoose from 'mongoose'
import { logger } from './logger.js'

export async function connectToDatabase(uriOverride?: string): Promise<typeof mongoose> {
  const uri = uriOverride ?? process.env.MONGODB_URI
  if (!uri) {
    throw new Error('MONGODB_URI is required.')
  }

  mongoose.set('strictQuery', true)
  const conn = await mongoose.connect(uri, {
    autoIndex: process.env.NODE_ENV !== 'production',
    serverSelectionTimeoutMS: 5000,
  })
  logger.info('Connected to MongoDB', { readyState: conn.connection.readyState })
  return conn
}

export async function disconnectFromDatabase(): Promise<void> {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect()
    logger.info('Disconnected from MongoDB')
  }
}

