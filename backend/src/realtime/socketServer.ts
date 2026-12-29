import type { Server as HttpServer } from 'node:http'
import mongoose from 'mongoose'
import { Server as SocketIOServer } from 'socket.io'
import { createAdapter } from '@socket.io/redis-adapter'
import { createClient, type RedisClientType } from 'redis'
import { getAllowedOrigins } from '../config/env.js'
import { logger } from '../config/logger.js'
import { authenticateTokenString } from '../middleware/authenticate.js'
import { ProjectModel } from '../models/Project.js'
import { ProjectMemberModel } from '../models/ProjectMember.js'
import { TaskModel } from '../models/Task.js'
import { setRealtimeServer } from '../services/auditService.js'
import { isSessionFamilyActive } from '../services/sessionService.js'

let redisPublisher: RedisClientType | undefined
let redisSubscriber: RedisClientType | undefined

function parseCookies(cookieHeader?: string): Record<string, string> {
  const out: Record<string, string> = {}
  if (!cookieHeader) return out
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=')
    if (idx === -1) continue
    const key = part.slice(0, idx).trim()
    const rawVal = part.slice(idx + 1).trim()
    let val: string
    try {
      val = decodeURIComponent(rawVal)
    } catch {
      val = rawVal
    }
    if (key) out[key] = val
  }
  return out
}

export function attachSocketServer(httpServer: HttpServer): SocketIOServer {
  const allowedOrigins = getAllowedOrigins()
  const io = new SocketIOServer(httpServer, {
    cors: {
      origin(origin, callback) {
        if (!origin || allowedOrigins.has(origin)) {
          callback(null, true)
          return
        }
        callback(new Error('Origin not allowed by CORS.'))
      },
      credentials: true,
    },
  })

  const redisUrl = process.env.REDIS_URL
  if (redisUrl) {
    redisPublisher = createClient({ url: redisUrl })
    redisSubscriber = redisPublisher.duplicate()
    let adapterAttached = false
    const attachAdapterWhenReady = () => {
      if (!adapterAttached && redisPublisher?.isReady && redisSubscriber?.isReady) {
        adapterAttached = true
        io.adapter(createAdapter(redisPublisher, redisSubscriber))
        logger.info('Socket.IO is using the Redis adapter for cross-instance events')
      }
    }
    for (const client of [redisPublisher, redisSubscriber]) {
      client.on('error', (error) => {
        logger.error('Redis realtime connection error', { errorType: error.name })
      })
      client.on('ready', attachAdapterWhenReady)
    }
    void Promise.all([redisPublisher.connect(), redisSubscriber.connect()])
      .then(attachAdapterWhenReady)
      .catch(() => {
        logger.warn('Redis is not ready; Socket.IO will use the local adapter until Redis reconnects')
      })
  }

  io.use(async (socket, next) => {
    try {
      const authToken =
        typeof socket.handshake.auth?.token === 'string'
          ? socket.handshake.auth.token
          : parseCookies(socket.handshake.headers.cookie).accessToken

      if (!authToken) {
        next(new Error('Authentication required.'))
        return
      }
      const auth = await authenticateTokenString(authToken)
      socket.data.auth = auth
      next()
    } catch {
      next(new Error('Invalid authentication session.'))
    }
  })

  io.on('connection', (socket) => {
    const auth = socket.data.auth
    const sessionFamilyId = auth.sessionFamilyId
    const accessTokenExpiresAt = auth.accessTokenExpiresAt
    if (!sessionFamilyId || !accessTokenExpiresAt) {
      socket.disconnect(true)
      return
    }
    let expiryTimer: ReturnType<typeof setTimeout> | undefined
    const disconnectAtTokenExpiry = (): void => {
      const remaining = accessTokenExpiresAt.getTime() - Date.now()
      if (remaining <= 0) {
        socket.disconnect(true)
        return
      }
      expiryTimer = setTimeout(disconnectAtTokenExpiry, Math.min(remaining, 2_147_483_647))
    }
    disconnectAtTokenExpiry()
    socket.once('disconnect', () => {
      if (expiryTimer) clearTimeout(expiryTimer)
    })
    // Join user and session rooms before verifying session state so revocations cannot miss this socket.
    void (async () => {
      try {
        await Promise.all([
          socket.join(`session:${sessionFamilyId}`),
          socket.join(`user:${auth.userId}`),
        ])
        const activeSession = await isSessionFamilyActive(auth.userId, sessionFamilyId)
        if (!activeSession) {
          socket.disconnect(true)
          return
        }
        if (auth.organizationId && socket.connected) {
          await socket.join(`org:${auth.organizationId}`)
        }
      } catch (error) {
        logger.error('Failed to validate socket session after connection', {
          userId: auth.userId,
          error,
        })
        socket.disconnect(true)
      }
    })()

    socket.on('subscribe:project', async (projectId: unknown, ack?: (res: { ok: boolean; error?: string }) => void) => {
      try {
        if (typeof projectId !== 'string' || !mongoose.Types.ObjectId.isValid(projectId) || !auth.organizationId) {
          ack?.({ ok: false, error: 'Project subscription denied.' })
          return
        }
        const project = await ProjectModel.findOne({
          _id: projectId,
          organizationId: auth.organizationId,
          deletedAt: { $exists: false },
        }).lean()
        if (!project) {
          ack?.({ ok: false, error: 'Project not found.' })
          return
        }

        if (auth.role !== 'admin' && !auth.isSuperadmin) {
          const isManager = project.managerMembershipId?.toString() === auth.membershipId
          const isMember = await ProjectMemberModel.exists({
            organizationId: auth.organizationId,
            projectId: project._id,
            membershipId: auth.membershipId,
          })
          const hasAssignedTask = await TaskModel.exists({
            organizationId: auth.organizationId,
            projectId: project._id,
            assigneeMembershipId: auth.membershipId,
            deletedAt: { $exists: false },
          })
          if (!isManager && !isMember && !hasAssignedTask) {
            ack?.({ ok: false, error: 'Forbidden.' })
            return
          }
        }

        await socket.join(`project:${project._id.toString()}`)
        ack?.({ ok: true })
      } catch {
        ack?.({ ok: false, error: 'Subscription error.' })
      }
    })

    socket.on('unsubscribe:project', async (projectId: unknown, ack?: (res: { ok: boolean }) => void) => {
      if (typeof projectId === 'string') {
        await socket.leave(`project:${projectId}`)
        ack?.({ ok: true })
        return
      }
      ack?.({ ok: false })
    })

    socket.on('disconnect', () => {
      logger.debug('Socket disconnected', { userId: auth.userId })
    })
  })

  setRealtimeServer(io)
  return io
}


export async function closeRealtimeConnections(): Promise<void> {
  const clients = [redisPublisher, redisSubscriber].filter(
    (client): client is RedisClientType => Boolean(client),
  )
  redisPublisher = undefined
  redisSubscriber = undefined
  await Promise.allSettled(clients.map((client) => client.quit()))
}

