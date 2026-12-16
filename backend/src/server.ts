import http from 'node:http'
import { createApp } from './app.js'
import { connectToDatabase, disconnectFromDatabase } from './config/database.js'
import { validateStartupEnv } from './config/env.js'
import { logger } from './config/logger.js'
import { CourseRequestModel } from './models/CourseRequest.js'
import { DiscussionMessageModel } from './models/DiscussionMessage.js'
import { MonthlyReportRunModel } from './models/MonthlyReportRun.js'
import { attachSocketServer, closeRealtimeConnections } from './realtime/socketServer.js'
import { startMonthlyPerformanceReportScheduler, stopMonthlyPerformanceReportScheduler } from './services/monthlyReportService.js'

const env = validateStartupEnv()
const app = createApp()
const server = http.createServer(app)
attachSocketServer(server)

server.listen(env.PORT, () => {
  logger.info('Backend listening', { port: env.PORT, env: env.NODE_ENV })
})

let shuttingDown = false
async function connectWithRetry(): Promise<void> {
  let attempt = 0
  while (!shuttingDown) {
    try {
      await connectToDatabase(env.MONGODB_URI)
      await Promise.all([
        CourseRequestModel.createIndexes(),
        DiscussionMessageModel.createIndexes(),
        MonthlyReportRunModel.createIndexes(),
      ])
      startMonthlyPerformanceReportScheduler()
      return
    } catch (error) {
      attempt += 1
      const retryInMs = Math.min(1000 * 2 ** Math.min(attempt - 1, 5), 30_000)
      logger.warn('MongoDB is unavailable; retrying connection', {
        attempt,
        retryInMs,
        error: error instanceof Error ? error.message : String(error),
      })
      await new Promise((resolve) => setTimeout(resolve, retryInMs))
    }
  }
}
void connectWithRetry()

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return
  shuttingDown = true
  stopMonthlyPerformanceReportScheduler()
  logger.info('Shutdown signal received', { signal })

  server.close(async (error) => {
    if (error) {
      logger.error('Failed to close HTTP server cleanly', { error })
      process.exitCode = 1
    }
    await closeRealtimeConnections()
    await disconnectFromDatabase()
  })
}

process.on('SIGINT', () => void shutdown('SIGINT'))
process.on('SIGTERM', () => void shutdown('SIGTERM'))

