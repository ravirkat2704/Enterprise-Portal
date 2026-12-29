import cookieParser from 'cookie-parser'
import cors from 'cors'
import express, { type Express } from 'express'
import helmet from 'helmet'
import mongoose from 'mongoose'
import { getAllowedOrigins } from './config/env.js'
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js'
import { requestContext } from './middleware/requestContext.js'
import { apiRateLimiter } from './middleware/rateLimiters.js'
import attachmentsRouter from './routes/attachments.js'
import authRouter from './routes/auth.js'
import coursesRouter from './routes/courses.js'
import employeeRouter from './routes/employee.js'
import exportsRouter from './routes/exports.js'
import invitationsRouter from './routes/invitations.js'
import managerRouter from './routes/manager.js'
import notificationsRouter from './routes/notifications.js'
import organizationsRouter from './routes/organizations.js'
import platformRouter from './routes/platform.js'
import projectsRouter from './routes/projects.js'
import tasksRouter from './routes/tasks.js'

export function createApp(): Express {
  const app = express()
  const allowedOrigins = getAllowedOrigins()

  app.disable('x-powered-by')
  app.set('trust proxy', 1)
  app.use(helmet())
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin || allowedOrigins.has(origin)) {
          callback(null, true)
          return
        }
        callback(new Error('This origin is not allowed by CORS.'))
      },
      credentials: true,
    }),
  )
  app.use(express.json({ limit: '256kb' }))
  app.use(cookieParser())
  app.use(requestContext)
  app.use('/api', apiRateLimiter)

  const healthHandler = (_request: express.Request, response: express.Response) => {
    const connected = mongoose.connection.readyState === 1
    response.status(connected ? 200 : 503).json({
      status: connected ? 'ok' : 'unavailable',
      database: connected ? 'connected' : 'disconnected',
    })
  }

  app.get('/api/health', healthHandler)
  app.get('/api/ready', healthHandler)

  app.use('/api/auth', authRouter)
  app.use('/api/courses', coursesRouter)
  app.use('/api/invitations', invitationsRouter)
  app.use('/api/platform', platformRouter)
  app.use('/api/superadmin', platformRouter)
  app.use('/api/organizations', organizationsRouter)
  app.use('/api/projects', projectsRouter)
  app.use('/api/tasks', tasksRouter)
  app.use('/api/attachments', attachmentsRouter)
  app.use('/api/manager', managerRouter)
  app.use('/api/employee', employeeRouter)
  app.use('/api/notifications', notificationsRouter)
  app.use('/api/exports', exportsRouter)

  app.use(notFoundHandler)
  app.use(errorHandler)

  return app
}

