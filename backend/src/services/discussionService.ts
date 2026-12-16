import type { AuthContext } from '../types/express.js'
import { DiscussionMessageModel } from '../models/DiscussionMessage.js'
import { emitProjectEvent, recordActivityEvent, recordAuditLog } from './auditService.js'
import { assertProjectReadableByActor } from './projectService.js'
import { sanitizePlainText } from '../utils/sanitize.js'
import { parsePagination } from '../utils/pagination.js'
import { toObjectId } from '../utils/validation.js'
import { AppError } from '../utils/errors.js'

export async function listProjectDiscussion(
  actor: AuthContext,
  organizationId: string,
  projectId: string,
  query: Record<string, unknown>,
) {
  const project = await assertProjectReadableByActor(actor, organizationId, projectId)
  const { page, limit, skip } = parsePagination(query, {
    allowedSortFields: ['createdAt'],
    defaultSortBy: 'createdAt',
  })
  const filter = { organizationId: project.organizationId, projectId: project._id }
  const [messages, total] = await Promise.all([
    DiscussionMessageModel.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    DiscussionMessageModel.countDocuments(filter),
  ])
  return {
    items: messages.reverse().map((message) => ({
      id: message._id.toString(),
      projectId: message.projectId.toString(),
      authorMembershipId: message.authorMembershipId.toString(),
      authorName: message.authorName,
      body: message.body,
      createdAt: message.createdAt,
    })),
    pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
  }
}

export async function createProjectDiscussionMessage(
  actor: AuthContext,
  organizationId: string,
  projectId: string,
  body: string,
  meta: { requestId?: string; ipAddress?: string; userAgent?: string } = {},
) {
  const project = await assertProjectReadableByActor(actor, organizationId, projectId)
  const membershipId = actor.membership?._id
  if (!membershipId) throw new AppError(403, 'Organization membership is required.', 'FORBIDDEN')

  const message = await DiscussionMessageModel.create({
    organizationId: project.organizationId,
    projectId: project._id,
    authorMembershipId: toObjectId(membershipId.toString(), 'membershipId'),
    authorName: actor.fullName,
    body: sanitizePlainText(body),
  })
  const payload = {
    id: message._id.toString(),
    projectId: message.projectId.toString(),
    authorMembershipId: message.authorMembershipId.toString(),
    authorName: message.authorName,
    body: message.body,
    createdAt: message.createdAt,
  }

  emitProjectEvent(project._id.toString(), 'discussion:message', payload)
  await recordAuditLog({
    scope: 'organization',
    organizationId: project.organizationId,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'project.discussion_message_created',
    targetType: 'discussionMessage',
    targetId: message._id.toString(),
    metadata: { projectId: project._id.toString() },
    ...meta,
  })
  await recordActivityEvent({
    scope: 'organization',
    organizationId: project.organizationId,
    actorUserId: actor.userId,
    actorMembershipId: membershipId,
    actorName: actor.fullName,
    action: 'project.discussion_message_created',
    entityType: 'project',
    entityId: project._id.toString(),
    summary: `${actor.fullName} posted in ${project.name}`,
  })
  return payload
}
