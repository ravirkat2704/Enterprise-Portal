import mongoose from 'mongoose'
import { getEnv } from '../config/env.js'
import { sendInvitationEmail } from '../config/mailer.js'
import { DepartmentModel } from '../models/Department.js'
import { CourseModel } from '../models/Course.js'
import { InvitationModel } from '../models/Invitation.js'
import type { CourseDomain } from '../models/Course.js'
import { MembershipModel, type OrgRole } from '../models/Membership.js'
import { OrganizationModel } from '../models/Organization.js'
import { TeamModel } from '../models/Team.js'
import { UserModel } from '../models/User.js'
import type { AuthContext } from '../types/express.js'
import { generateOpaqueToken, hashPassword, sha256Hex, verifyPassword } from '../utils/crypto.js'
import { AppError } from '../utils/errors.js'
import { normalizeEmail, toObjectId } from '../utils/validation.js'
import { createNotification, recordActivityEvent, recordAuditLog } from './auditService.js'
import { revokeAllUserSessions } from './sessionService.js'

export interface CreateInvitationInput {
  organizationId: string
  email: string
  firstName?: string
  lastName?: string
  role: OrgRole
  designation?: string
  courseDomains?: CourseDomain[]
  departmentId?: string
  teamId?: string
  managerMembershipId?: string
}

export async function createInvitation(
  actor: AuthContext,
  input: CreateInvitationInput,
  requestMeta: { requestId?: string; ipAddress?: string; userAgent?: string } = {},
) {
  const email = normalizeEmail(input.email)
  const orgObjectId = toObjectId(input.organizationId, 'organizationId')

  const organization = await OrganizationModel.findById(orgObjectId)
  if (!organization || organization.status !== 'active') {
    throw new AppError(404, 'Active organization not found.', 'ORGANIZATION_NOT_FOUND')
  }

  // Enforce inviter authority by role
  if (actor.isSuperadmin) {
    if (input.role !== 'admin') {
      throw new AppError(
        403,
        'Platform superadmin invitations are restricted to Organization Admin accounts.',
        'FORBIDDEN_INVITE_ROLE',
      )
    }
  } else {
    if (!actor.membership || actor.organizationId !== orgObjectId.toString()) {
      throw new AppError(403, 'You do not have permission to invite into this organization.', 'FORBIDDEN')
    }
    if (input.role === 'admin') {
      throw new AppError(403, 'Only a platform superadmin can invite organization admins.', 'FORBIDDEN_INVITE_ROLE')
    }
    if (actor.membership.role !== 'admin' || input.role !== 'manager') {
      throw new AppError(403, 'Organization admins can invite managers. Employees register through the public registration page.', 'FORBIDDEN_INVITE_ROLE')
    }
  }

  if (input.role !== 'manager' && input.courseDomains?.length) {
    throw new AppError(400, 'Course domains can only be assigned to managers.', 'INVALID_COURSE_DOMAINS')
  }
  if (input.role === 'manager' && !input.courseDomains?.length) {
    throw new AppError(400, 'Assign at least one course domain to a manager.', 'COURSE_DOMAIN_REQUIRED')
  }
  if (input.role === 'manager' && input.courseDomains?.length) {
    const validDomains = await CourseModel.distinct('code', { code: { $in: input.courseDomains } })
    if (validDomains.length !== new Set(input.courseDomains).size) {
      throw new AppError(400, 'Select course domains from the course catalog.', 'INVALID_COURSE_DOMAINS')
    }
  }

  // Verify department, team, and manager belong to the same organization
  let departmentObjectId: mongoose.Types.ObjectId | undefined
  if (input.departmentId) {
    departmentObjectId = toObjectId(input.departmentId, 'departmentId')
    const dept = await DepartmentModel.findOne({
      _id: departmentObjectId,
      organizationId: orgObjectId,
      status: 'active',
    })
    if (!dept) {
      throw new AppError(400, 'Referenced department does not belong to this organization.', 'INVALID_DEPARTMENT')
    }
  }

  let teamObjectId: mongoose.Types.ObjectId | undefined
  if (input.teamId) {
    teamObjectId = toObjectId(input.teamId, 'teamId')
    const team = await TeamModel.findOne({
      _id: teamObjectId,
      organizationId: orgObjectId,
      status: 'active',
    })
    if (!team) {
      throw new AppError(400, 'Referenced team does not belong to this organization.', 'INVALID_TEAM')
    }
  }

  let managerMembershipObjectId: mongoose.Types.ObjectId | undefined
  if (actor.membership?.role === 'manager') {
    managerMembershipObjectId = actor.membership._id as mongoose.Types.ObjectId
  } else if (input.managerMembershipId) {
    managerMembershipObjectId = toObjectId(input.managerMembershipId, 'managerMembershipId')
    const managerMembership = await MembershipModel.findOne({
      _id: managerMembershipObjectId,
      organizationId: orgObjectId,
      role: { $in: ['admin', 'manager'] },
      status: 'active',
    })
    if (!managerMembership) {
      throw new AppError(
        400,
        'Referenced reporting manager does not belong to this organization.',
        'INVALID_MANAGER',
      )
    }
  }

  // Prevent inviting existing superadmin or existing active org member
  const existingUser = await UserModel.findOne({ email })
  if (existingUser?.isSuperadmin) {
    throw new AppError(409, 'This email cannot be invited to an organization.', 'INVALID_INVITEE')
  }
  if (existingUser) {
    const otherOrgMembership = await MembershipModel.findOne({
      organizationId: { $ne: orgObjectId },
      userId: existingUser._id,
      status: { $ne: 'removed' },
    })
    if (otherOrgMembership) {
      throw new AppError(409, 'This user already belongs to another organization.', 'EMPLOYEE_ORGANIZATION_CONFLICT')
    }
    const existingMembership = await MembershipModel.findOne({
      organizationId: orgObjectId,
      userId: existingUser._id,
      status: { $ne: 'removed' },
    })
    if (existingMembership) {
      throw new AppError(409, 'This user is already a member of the organization.', 'ALREADY_MEMBER')
    }
  }

  // Revoke any prior pending invitation for the same org/email
  await InvitationModel.updateMany(
    { organizationId: orgObjectId, email, status: 'pending' },
    {
      $set: {
        status: 'revoked',
        revokedAt: new Date(),
        revokedByUserId: toObjectId(actor.userId, 'actorUserId'),
      },
    },
  )

  const env = getEnv()
  const rawToken = generateOpaqueToken(32)
  const temporaryPassword = generateOpaqueToken(12)
  const expiresAt = new Date(Date.now() + env.INVITATION_TTL_HOURS * 60 * 60 * 1000)

  const invitation = await InvitationModel.create({
    organizationId: orgObjectId,
    email,
    intendedFirstName: input.firstName?.trim(),
    intendedLastName: input.lastName?.trim(),
    role: input.role,
    designation: input.designation?.trim(),
    courseDomains: input.role === 'manager' ? input.courseDomains ?? [] : [],
    inviterUserId: toObjectId(actor.userId, 'actorUserId'),
    inviterMembershipId: actor.membership?._id,
    departmentId: departmentObjectId,
    teamId: teamObjectId,
    managerMembershipId: managerMembershipObjectId,
    tokenHash: sha256Hex(rawToken),
    temporaryPasswordHash: await hashPassword(temporaryPassword),
    expiresAt,
    status: 'pending',
  })

  const setupUrl = `${env.FRONTEND_URL.replace(/\/+$/, '')}/accept-invitation?token=${rawToken}`
  const recipientName = [input.firstName, input.lastName].filter(Boolean).join(' ').trim()

  let emailDelivery: { deliveredVia: 'smtp' | 'dev_console' }
  try {
    emailDelivery = await sendInvitationEmail({
      to: email,
      recipientName,
      organizationName: organization.name,
      role: input.role,
      setupUrl,
      temporaryPassword,
      expiresHours: env.INVITATION_TTL_HOURS,
    })
  } catch (error) {
    await InvitationModel.deleteOne({ _id: invitation._id })
    throw error
  }

  await recordAuditLog({
    scope: actor.isSuperadmin ? 'platform' : 'organization',
    organizationId: orgObjectId,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'invitation.created',
    targetType: 'invitation',
    targetId: invitation._id.toString(),
    metadata: { invitedEmail: email, role: input.role, deliveredVia: emailDelivery.deliveredVia },
    ...requestMeta,
  })

  await recordActivityEvent({
    scope: 'organization',
    organizationId: orgObjectId,
    actorUserId: actor.userId,
    actorMembershipId: actor.membership?._id as mongoose.Types.ObjectId | undefined,
    actorName: actor.fullName,
    action: 'invitation.created',
    entityType: 'invitation',
    entityId: invitation._id.toString(),
    summary: `${actor.fullName} invited ${email} as ${input.role}`,
  })

  return {
    id: invitation._id.toString(),
    organizationId: orgObjectId.toString(),
    email: invitation.email,
    role: invitation.role,
    designation: invitation.designation,
    courseDomains: invitation.courseDomains,
    status: invitation.status,
    expiresAt: invitation.expiresAt,
    deliveredVia: emailDelivery.deliveredVia,
    ...(env.NODE_ENV === 'test' ? { devSetupToken: rawToken, devTemporaryPassword: temporaryPassword } : {}),
  }
}

export async function verifyInvitationToken(rawToken: string) {
  const tokenHash = sha256Hex(rawToken)
  const invitation = await InvitationModel.findOne({
    tokenHash,
    status: 'pending',
    expiresAt: { $gt: new Date() },
  }).populate<{ organizationId: { _id: mongoose.Types.ObjectId; name: string; status: string } }>(
    'organizationId',
    'name status',
  )

  if (!invitation || !invitation.organizationId || invitation.organizationId.status !== 'active') {
    throw new AppError(400, 'This invitation link is invalid or has expired.', 'INVALID_INVITATION')
  }

  return {
    email: invitation.email,
    organizationId: invitation.organizationId._id.toString(),
    organizationName: invitation.organizationId.name,
    role: invitation.role,
    designation: invitation.designation,
    courseDomains: invitation.courseDomains ?? [],
    intendedFirstName: invitation.intendedFirstName,
    intendedLastName: invitation.intendedLastName,
    expiresAt: invitation.expiresAt,
  }
}

export async function acceptInvitation(
  input: {
    token: string
    temporaryPassword: string
    fullName?: string
    firstName?: string
    lastName?: string
    password: string
    expectedEmail?: string
  },
  requestMeta: { requestId?: string; ipAddress?: string; userAgent?: string } = {},
) {
  const passwordHash = await hashPassword(input.password)
  const tokenHash = sha256Hex(input.token)
  const now = new Date()

  // Atomically consume the invitation first to prevent replay or concurrent acceptance.
  const pendingInvitation = await InvitationModel.findOne({
    tokenHash,
    status: 'pending',
    expiresAt: { $gt: now },
  }).select('+temporaryPasswordHash')
  if (!pendingInvitation || !(await verifyPassword(input.temporaryPassword, pendingInvitation.temporaryPasswordHash))) {
    throw new AppError(403, 'The temporary password is incorrect.', 'INVALID_TEMPORARY_PASSWORD')
  }

  const invitation = await InvitationModel.findOneAndUpdate(
    {
      tokenHash,
      status: 'pending',
      expiresAt: { $gt: now },
    },
    {
      $set: {
        status: 'accepted',
        acceptedAt: now,
      },
    },
    { returnDocument: 'before' },
  )

  if (!invitation) {
    throw new AppError(
      400,
      'This invitation link is invalid, expired, or has already been used.',
      'INVALID_INVITATION',
    )
  }

  const rollbackConsumption = async () => {
    await InvitationModel.updateOne(
      { _id: invitation._id, status: 'accepted', acceptedAt: now },
      { $set: { status: 'pending' }, $unset: { acceptedAt: 1, acceptedByUserId: 1 } },
    )
  }

  try {
    if (input.expectedEmail && normalizeEmail(input.expectedEmail) !== invitation.email) {
      await rollbackConsumption()
      throw new AppError(
        403,
        'This invitation was issued for a different email address.',
        'EMAIL_MISMATCH',
      )
    }

    const organization = await OrganizationModel.findById(invitation.organizationId)
    if (!organization || organization.status !== 'active') {
      await rollbackConsumption()
      throw new AppError(400, 'The target organization is no longer active.', 'ORGANIZATION_INACTIVE')
    }

    const firstName =
      input.firstName?.trim() ||
      input.fullName?.trim().split(/\s+/)[0] ||
      invitation.intendedFirstName ||
      'Team'
    const lastName =
      input.lastName?.trim() ||
      (input.fullName?.trim().split(/\s+/).slice(1).join(' ') || invitation.intendedLastName || '')
    const fullName = (input.fullName?.trim() || `${firstName} ${lastName}`.trim()).slice(0, 120)

    let user = await UserModel.findOne({ email: invitation.email })
    if (user) {
      if (user.isSuperadmin || user.deletedAt || user.accountStatus !== 'active') {
        await rollbackConsumption()
        throw new AppError(403, 'This account is not eligible to accept invitations.', 'FORBIDDEN')
      }
      user.fullName = fullName
      user.firstName = firstName
      user.lastName = lastName
      user.passwordHash = passwordHash
      user.verified = true
      user.accountStatus = 'active'
      await user.save()
      await revokeAllUserSessions(user._id, 'invitation_accepted')
    } else {
      user = await UserModel.create({
        fullName,
        firstName,
        lastName,
        email: invitation.email,
        passwordHash,
        verified: true,
        isSuperadmin: false,
        accountStatus: 'active',
      })
    }

    const otherOrgMembership = await MembershipModel.findOne({
      organizationId: { $ne: invitation.organizationId },
      userId: user._id,
      status: { $ne: 'removed' },
    })
    if (otherOrgMembership) {
      await rollbackConsumption()
      throw new AppError(409, 'This user already belongs to another organization.', 'EMPLOYEE_ORGANIZATION_CONFLICT')
    }

    const existingMembership = await MembershipModel.findOne({
      organizationId: invitation.organizationId,
      userId: user._id,
    })

    let membership
    if (existingMembership) {
      if (existingMembership.status !== 'removed') {
        await rollbackConsumption()
        throw new AppError(409, 'This user already holds an organization membership.', 'ALREADY_MEMBER')
      }
      existingMembership.role = invitation.role
      existingMembership.designation = invitation.designation
      existingMembership.courseDomains = invitation.courseDomains ?? []
      existingMembership.departmentId = invitation.departmentId
      existingMembership.teamId = invitation.teamId
      existingMembership.managerMembershipId = invitation.managerMembershipId
      existingMembership.status = 'active'
      existingMembership.joinedAt = now
      membership = await existingMembership.save()
    } else {
      membership = await MembershipModel.create({
        organizationId: invitation.organizationId,
        userId: user._id,
        role: invitation.role,
        designation: invitation.designation,
        courseDomains: invitation.courseDomains ?? [],
        departmentId: invitation.departmentId,
        teamId: invitation.teamId,
        managerMembershipId: invitation.managerMembershipId,
        status: 'active',
        joinedAt: now,
      })
    }

    await InvitationModel.updateOne(
      { _id: invitation._id },
      { $set: { acceptedByUserId: user._id } },
    )

    await recordAuditLog({
      scope: 'organization',
      organizationId: invitation.organizationId,
      actorUserId: user._id,
      actorEmail: user.email,
      actorRole: invitation.role,
      action: 'invitation.accepted',
      targetType: 'membership',
      targetId: membership._id.toString(),
      metadata: { invitationId: invitation._id.toString(), role: invitation.role },
      ...requestMeta,
    })

    await recordActivityEvent({
      scope: 'organization',
      organizationId: invitation.organizationId,
      actorUserId: user._id,
      actorMembershipId: membership._id as mongoose.Types.ObjectId,
      actorName: user.fullName,
      action: 'invitation.accepted',
      entityType: 'membership',
      entityId: membership._id.toString(),
      summary: `${user.fullName} accepted their ${invitation.role} invitation`,
    })

    await createNotification({
      organizationId: invitation.organizationId,
      recipientUserId: invitation.inviterUserId,
      recipientMembershipId: invitation.inviterMembershipId,
      type: 'invitation.accepted',
      title: 'Invitation accepted',
      message: `${user.fullName} (${user.email}) joined ${organization.name} as ${invitation.role}.`,
      entityType: 'membership',
      entityId: membership._id.toString(),
    })

    return {
      user: {
        id: user._id.toString(),
        fullName: user.fullName,
        email: user.email,
        role: membership.role,
        organizationId: invitation.organizationId.toString(),
      },
      message: 'Invitation accepted. You can now sign in with your password.',
    }
  } catch (error) {
    if (!(error instanceof AppError)) {
      await rollbackConsumption()
    }
    throw error
  }
}

export async function revokeInvitation(
  actor: AuthContext,
  organizationId: string,
  invitationId: string,
  requestMeta: { requestId?: string; ipAddress?: string; userAgent?: string } = {},
) {
  const orgObjectId = toObjectId(organizationId, 'organizationId')
  const invObjectId = toObjectId(invitationId, 'invitationId')

  const invitation = await InvitationModel.findOne({
    _id: invObjectId,
    organizationId: orgObjectId,
  })
  if (!invitation) {
    throw new AppError(404, 'Invitation not found.', 'NOT_FOUND')
  }
  if (invitation.status !== 'pending') {
    throw new AppError(400, 'Only pending invitations can be revoked.', 'INVALID_STATUS')
  }
  if (
    !actor.isSuperadmin &&
    actor.membership?.role === 'manager' &&
    invitation.role !== 'employee'
  ) {
    throw new AppError(403, 'Managers can only revoke employee invitations.', 'FORBIDDEN')
  }

  invitation.status = 'revoked'
  invitation.revokedAt = new Date()
  invitation.revokedByUserId = toObjectId(actor.userId, 'actorUserId')
  await invitation.save()

  await recordAuditLog({
    scope: actor.isSuperadmin ? 'platform' : 'organization',
    organizationId: orgObjectId,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'invitation.revoked',
    targetType: 'invitation',
    targetId: invitation._id.toString(),
    ...requestMeta,
  })

  return { message: 'Invitation revoked.' }
}

export async function resendInvitation(
  actor: AuthContext,
  organizationId: string,
  invitationId: string,
  requestMeta: { requestId?: string; ipAddress?: string; userAgent?: string } = {},
) {
  const orgObjectId = toObjectId(organizationId, 'organizationId')
  const invObjectId = toObjectId(invitationId, 'invitationId')

  const invitation = await InvitationModel.findOne({
    _id: invObjectId,
    organizationId: orgObjectId,
  })
  if (!invitation) {
    throw new AppError(404, 'Invitation not found.', 'NOT_FOUND')
  }
  if (invitation.status !== 'pending' && invitation.status !== 'expired') {
    throw new AppError(400, 'Only pending or expired invitations can be resent.', 'INVALID_STATUS')
  }
  if (
    !actor.isSuperadmin &&
    actor.membership?.role === 'manager' &&
    invitation.role !== 'employee'
  ) {
    throw new AppError(403, 'Managers can only resend employee invitations.', 'FORBIDDEN')
  }

  const organization = await OrganizationModel.findById(orgObjectId)
  if (!organization || organization.status !== 'active') {
    throw new AppError(404, 'Active organization not found.', 'ORGANIZATION_NOT_FOUND')
  }

  const env = getEnv()
  const prevState = {
    tokenHash: invitation.tokenHash,
    temporaryPasswordHash: invitation.temporaryPasswordHash,
    expiresAt: invitation.expiresAt,
    status: invitation.status,
  }
  const rawToken = generateOpaqueToken(32)
  const temporaryPassword = generateOpaqueToken(12)
  invitation.tokenHash = sha256Hex(rawToken)
  invitation.temporaryPasswordHash = await hashPassword(temporaryPassword)
  invitation.expiresAt = new Date(Date.now() + env.INVITATION_TTL_HOURS * 60 * 60 * 1000)
  invitation.status = 'pending'
  await invitation.save()

  const setupUrl = `${env.FRONTEND_URL.replace(/\/+$/, '')}/accept-invitation?token=${rawToken}`
  const recipientName = [invitation.intendedFirstName, invitation.intendedLastName]
    .filter(Boolean)
    .join(' ')
    .trim()

  let delivery
  try {
    delivery = await sendInvitationEmail({
      to: invitation.email,
      recipientName,
      organizationName: organization.name,
      role: invitation.role,
      setupUrl,
      temporaryPassword,
      expiresHours: env.INVITATION_TTL_HOURS,
    })
  } catch (error) {
    invitation.tokenHash = prevState.tokenHash
    invitation.temporaryPasswordHash = prevState.temporaryPasswordHash
    invitation.expiresAt = prevState.expiresAt
    invitation.status = prevState.status
    await invitation.save().catch(() => undefined)
    throw error
  }

  await recordAuditLog({
    scope: actor.isSuperadmin ? 'platform' : 'organization',
    organizationId: orgObjectId,
    actorUserId: actor.userId,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'invitation.resent',
    targetType: 'invitation',
    targetId: invitation._id.toString(),
    metadata: { deliveredVia: delivery.deliveredVia },
    ...requestMeta,
  })

  return {
    message: 'Invitation resent.',
    expiresAt: invitation.expiresAt,
    deliveredVia: delivery.deliveredVia,
    ...(env.NODE_ENV === 'test' ? { devSetupToken: rawToken } : {}),
  }
}

