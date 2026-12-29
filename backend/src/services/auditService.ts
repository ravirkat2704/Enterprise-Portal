import type mongoose from 'mongoose'
import type { Server as SocketIOServer } from 'socket.io'
import { logger } from '../config/logger.js'
import { ActivityEventModel } from '../models/ActivityEvent.js'
import { AuditLogModel } from '../models/AuditLog.js'
import { NotificationModel } from '../models/Notification.js'
import { UserModel } from '../models/User.js'

let ioInstance: SocketIOServer | null = null

export function setRealtimeServer(io: SocketIOServer | null): void {
  ioInstance = io
}

export function getRealtimeServer(): SocketIOServer | null {
  return ioInstance
}

export function disconnectSessionFamilySockets(familyId: string): void {
  ioInstance?.in(`session:${familyId}`).disconnectSockets(true)
}

export function disconnectUserSockets(userId: string): void {
  ioInstance?.in(`user:${userId}`).disconnectSockets(true)
}

export function emitOrganizationEvent(organizationId: string, event: string, payload: unknown): void {
  if (!ioInstance) return
  ioInstance.to(`org:${organizationId}`).emit(event, payload)
}

export function emitProjectEvent(projectId: string, event: string, payload: unknown): void {
  if (!ioInstance) return
  ioInstance.to(`project:${projectId}`).emit(event, payload)
}

export function emitUserEvent(userId: string, event: string, payload: unknown): void {
  if (!ioInstance) return
  ioInstance.to(`user:${userId}`).emit(event, payload)
}

export function emitPlatformEvent(event: string, payload: unknown): void {
  if (!ioInstance) return
  ioInstance.to('platform:superadmin').emit(event, payload)
}

export function disconnectUserSockets(userId: string): void {
  if (!ioInstance) return
  ioInstance.in(`user:${userId}`).disconnectSockets(true)
}

export function emitWorkspaceEvent(
  organizationId: string,
  projectId: string | undefined,
  event: string,
  payload: unknown,
): void {
  if (!ioInstance) return
  if (projectId) {
    ioInstance.to(`project:${projectId}`).emit(event, payload)
    ioInstance.to(`org:${organizationId}`).emit(event, {
      organizationId,
      change: 'workspace-updated',
    })
  } else {
    ioInstance.to(`org:${organizationId}`).emit(event, payload)
  }
  ioInstance.to('platform:superadmin').emit(event, payload)
}

export function emitUserNotification(userId: string, payload: unknown): void {
  if (!ioInstance) return
  ioInstance.to(`user:${userId}`).emit('notification:new', payload)
}

export interface AuditInput {
  scope: 'platform' | 'organization'
  organizationId?: string | mongoose.Types.ObjectId
  actorUserId?: string | mongoose.Types.ObjectId
  actorEmail?: string
  actorRole: string
  action: string
  targetType: string
  targetId?: string
  reason?: string
  metadata?: Record<string, unknown>
  requestId?: string
  ipAddress?: string
  userAgent?: string
}

export async function recordAuditLog(input: AuditInput): Promise<void> {
  try {
    await AuditLogModel.create({
      scope: input.scope,
      organizationId: input.organizationId,
      actorUserId: input.actorUserId,
      actorEmail: input.actorEmail,
      actorRole: input.actorRole,
      action: input.action,
      targetType: input.targetType,
      targetId: input.targetId,
      reason: input.reason,
      metadata: input.metadata,
      requestId: input.requestId,
      ipAddress: input.ipAddress,
      userAgent: input.userAgent?.slice(0, 255),
    })
  } catch (error) {
    logger.error('Failed to persist audit log entry', {
      action: input.action,
      targetType: input.targetType,
      error,
    })
  }
}

export interface ActivityInput {
  scope: 'platform' | 'organization'
  organizationId?: string | mongoose.Types.ObjectId
  actorUserId?: string | mongoose.Types.ObjectId
  actorMembershipId?: string | mongoose.Types.ObjectId
  actorName: string
  action: string
  entityType: string
  entityId?: string
  summary: string
  metadata?: Record<string, unknown>
}

export async function recordActivityEvent(input: ActivityInput): Promise<void> {
  try {
    const created = await ActivityEventModel.create(input)
    if (input.organizationId) {
      const payload = {
        id: created._id.toString(),
        organizationId: created.organizationId?.toString(),
        createdAt: created.createdAt,
      }
      emitOrganizationEvent(input.organizationId.toString(), 'activity:new', payload)
      emitPlatformEvent('activity:new', payload)
    }
  } catch (error) {
    logger.error('Failed to persist activity event', { action: input.action, error })
  }
}

export interface NotificationInput {
  organizationId?: string | mongoose.Types.ObjectId
  recipientUserId: string | mongoose.Types.ObjectId
  recipientMembershipId?: string | mongoose.Types.ObjectId
  type: string
  title: string
  message: string
  entityType?: string
  entityId?: string
}

export async function createNotification(input: NotificationInput): Promise<void> {
  try {
    const category = input.type.startsWith('task.')
      ? 'tasks'
      : input.type.startsWith('project.')
        ? 'projects'
        : input.type.startsWith('invitation.') || input.type.startsWith('member.')
          ? 'team'
          : input.type.startsWith('course.')
            ? 'learning'
            : 'other'
    const recipient = await UserModel.findById(input.recipientUserId)
      .select('notificationPreferences')
      .lean()
    if (recipient?.notificationPreferences?.[category] === false) return

    const created = await NotificationModel.create({
      ...input,
      deliveredAt: new Date(),
    })
    emitUserNotification(input.recipientUserId.toString(), {
      id: created._id.toString(),
      organizationId: created.organizationId?.toString(),
      type: created.type,
      title: created.title,
      message: created.message,
      entityType: created.entityType,
      entityId: created.entityId,
      createdAt: created.createdAt,
    })
  } catch (error) {
    logger.error('Failed to create notification', { type: input.type, error })
  }
}

