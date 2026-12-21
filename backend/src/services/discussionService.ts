import type { AuthContext } from '../types/express.js'
import { DiscussionMessageModel } from '../models/DiscussionMessage.js'
import { MembershipModel } from '../models/Membership.js'
import { UserModel } from '../models/User.js'
import { emitProjectEvent, recordActivityEvent, recordAuditLog } from './auditService.js'
import { assertProjectReadableByActor } from './projectService.js'
import { sanitizePlainText } from '../utils/sanitize.js'
import { parsePagination } from '../utils/pagination.js'
import { toObjectId } from '../utils/validation.js'
import { AppError } from '../utils/errors.js'

async function actorForDiscussionOrganization(actor: AuthContext, organizationId: string): Promise<AuthContext> {
  if (actor.isSuperadmin) return actor

  const membership = await MembershipModel.findOne({
    organizationId: toObjectId(organizationId, 'organizationId'),
    userId: toObjectId(actor.userId, 'actorUserId'),
    status: 'active',
  })
  if (!membership) {
    throw new AppError(403, 'Active organization membership is required.', 'FORBIDDEN')
  }

  return {
    ...actor,
    role: membership.role,
    organizationId: membership.organizationId.toString(),
    membershipId: membership._id.toString(),
    membership,
  }
}

export async function listProjectDiscussion(
  actor: AuthContext,
  organizationId: string,
  projectId: string,
  query: Record<string, unknown>,
) {
  const scopedActor = await actorForDiscussionOrganization(actor, organizationId)
  const project = await assertProjectReadableByActor(scopedActor, organizationId, projectId)
  const { page, limit, skip } = parsePagination(query, {
    allowedSortFields: ['createdAt'],
    defaultSortBy: 'createdAt',
  })
  const filter = { organizationId: project.organizationId, projectId: project._id }
  const [messages, total] = await Promise.all([
    DiscussionMessageModel.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    DiscussionMessageModel.countDocuments(filter),
  ])
  const membershipIds = [...new Set(messages.map((m) => m.authorMembershipId.toString()))]
  const memberships = membershipIds.length
    ? await MembershipModel.find({ _id: { $in: membershipIds } })
        .select('_id userId role designation')
        .lean()
    : []
  const userIds = [...new Set(memberships.map((m) => m.userId.toString()))]
  const users = userIds.length
    ? await UserModel.find({ _id: { $in: userIds } })
        .select('_id avatarUrl')
        .lean()
    : []
  const userMap = new Map(users.map((u) => [u._id.toString(), u.avatarUrl]))
  const memberMap = new Map(
    memberships.map((m) => [
      m._id.toString(),
      {
        role: m.role,
        designation: m.designation,
        avatarUrl: userMap.get(m.userId.toString()),
      },
    ]),
  )

  return {
    items: messages.reverse().map((message) => {
      const meta = memberMap.get(message.authorMembershipId.toString())
      return {
        id: message._id.toString(),
        projectId: message.projectId.toString(),
        authorMembershipId: message.authorMembershipId.toString(),
        authorName: message.authorName,
        authorRole: meta?.role,
        authorDesignation: meta?.designation,
        authorAvatarUrl: meta?.avatarUrl,
        body: message.body,
        createdAt: message.createdAt,
      }
    }),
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
  const scopedActor = await actorForDiscussionOrganization(actor, organizationId)
  const project = await assertProjectReadableByActor(scopedActor, organizationId, projectId)
  const membershipId = scopedActor.membership?._id
  if (!membershipId) throw new AppError(403, 'Organization membership is required.', 'FORBIDDEN')

  const message = await DiscussionMessageModel.create({
    organizationId: project.organizationId,
    projectId: project._id,
    authorMembershipId: toObjectId(membershipId.toString(), 'membershipId'),
    authorName: scopedActor.fullName,
    body: sanitizePlainText(body),
  })
  const payload = {
    id: message._id.toString(),
    projectId: message.projectId.toString(),
    authorMembershipId: message.authorMembershipId.toString(),
    authorName: message.authorName,
    authorRole: scopedActor.role,
    authorDesignation: scopedActor.membership?.designation,
    authorAvatarUrl: scopedActor.user?.avatarUrl,
    body: message.body,
    createdAt: message.createdAt,
  }

  emitProjectEvent(project._id.toString(), 'discussion:message', payload)
  await recordAuditLog({
    scope: 'organization',
    organizationId: project.organizationId,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    actorRole: scopedActor.role,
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
    actorName: scopedActor.fullName,
    action: 'project.discussion_message_created',
    entityType: 'project',
    entityId: project._id.toString(),
    summary: `${actor.fullName} posted in ${project.name}`,
  })
  return payload
}
