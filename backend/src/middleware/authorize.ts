import type { NextFunction, Request, Response } from 'express'
import mongoose from 'mongoose'
import { MembershipModel, type OrgRole } from '../models/Membership.js'
import { OrganizationModel } from '../models/Organization.js'
import { recordAuditLog } from '../services/auditService.js'
import type { EffectiveRole } from '../types/express.js'
import { AppError } from '../utils/errors.js'

export function requireRoles(...roles: EffectiveRole[]) {
  return (request: Request, response: Response, next: NextFunction): void => {
    if (!request.auth) {
      response.status(401).json({ message: 'You are not signed in.', code: 'UNAUTHENTICATED' })
      return
    }

    if (!roles.includes(request.auth.role)) {
      response.status(403).json({
        message: 'You do not have permission to access this resource.',
        code: 'FORBIDDEN',
      })
      return
    }

    next()
  }
}

export function requireSuperadmin(request: Request, response: Response, next: NextFunction): void {
  if (!request.auth) {
    response.status(401).json({ message: 'You are not signed in.', code: 'UNAUTHENTICATED' })
    return
  }
  if (!request.auth.isSuperadmin || request.auth.role !== 'superadmin') {
    response.status(403).json({
      message: 'Platform superadmin access is required.',
      code: 'SUPERADMIN_REQUIRED',
    })
    return
  }
  next()
}

export interface OrganizationAccessOptions {
  allowedOrgRoles?: OrgRole[]
  allowSuperadmin?: boolean
  allowArchivedRead?: boolean
}

/**
 * Enforces strict tenant isolation for both `/organizations/:organizationId/...`
 * and session-derived `/manager/...` or `/employee/...` routes.
 * Never trusts client-supplied role or owner fields.
 */
export function requireOrganizationAccess(options: OrganizationAccessOptions = {}) {
  const {
    allowedOrgRoles = ['admin', 'manager', 'employee'],
    allowSuperadmin = false,
    allowArchivedRead = false,
  } = options

  return async (request: Request, _response: Response, next: NextFunction): Promise<void> => {
    try {
      const auth = request.auth
      if (!auth) {
        throw new AppError(401, 'You are not signed in.', 'UNAUTHENTICATED')
      }

      const paramOrgId = typeof request.params.organizationId === 'string'
        ? request.params.organizationId
        : undefined
      const targetOrgId = paramOrgId ?? auth.organizationId

      if (!targetOrgId || !mongoose.Types.ObjectId.isValid(targetOrgId)) {
        throw new AppError(403, 'You do not belong to an active organization.', 'ORG_SCOPE_REQUIRED')
      }

      const organization = await OrganizationModel.findById(targetOrgId)
      if (!organization) {
        throw new AppError(403, 'You do not have permission to access this organization.', 'FORBIDDEN')
      }

      if (auth.isSuperadmin) {
        if (!allowSuperadmin) {
          throw new AppError(
            403,
            'Superadmin must use explicit platform endpoints for this operation.',
            'FORBIDDEN',
          )
        }
        if (organization.status === 'archived' && !allowArchivedRead) {
          throw new AppError(403, 'This organization is archived.', 'ORGANIZATION_ARCHIVED')
        }
        void recordAuditLog({
          scope: 'platform',
          organizationId: organization._id,
          actorUserId: auth.userId,
          actorEmail: auth.email,
          actorRole: 'superadmin',
          action: 'superadmin.organization_scoped_access',
          targetType: 'organization',
          targetId: organization._id.toString(),
          metadata: { method: request.method, path: request.path },
          requestId: request.requestId,
          ipAddress: request.ip,
          userAgent: request.get('user-agent'),
        }).catch(() => undefined)
        request.orgContext = { organization, isSuperadmin: true }
        next()
        return
      }

      if (organization.status !== 'active' && !(allowArchivedRead && request.method === 'GET')) {
        throw new AppError(403, 'This organization is inactive or archived.', 'ORGANIZATION_INACTIVE')
      }

      const membership =
        auth.membership && auth.organizationId === organization._id.toString()
          ? auth.membership
          : await MembershipModel.findOne({
              organizationId: organization._id,
              userId: auth.userId,
              status: { $in: ['active', 'restricted'] },
            })

      if (!membership) {
        throw new AppError(
          403,
          'You do not have permission to access this organization.',
          'CROSS_TENANT_DENIED',
        )
      }

      if (!allowedOrgRoles.includes(membership.role)) {
        throw new AppError(
          403,
          'You do not have permission to access this resource.',
          'FORBIDDEN',
        )
      }

      const isMutation = !['GET', 'HEAD', 'OPTIONS'].includes(request.method.toUpperCase())
      if (membership.status === 'restricted' && isMutation) {
        throw new AppError(403, 'This organization membership has read-only access while restricted.', 'READ_ONLY_ACCESS')
      }

      request.orgContext = { organization, membership, isSuperadmin: false }
      next()
    } catch (error) {
      next(error)
    }
  }
}

export function assertSameOrganization(
  recordOrganizationId: mongoose.Types.ObjectId | string | undefined,
  expectedOrganizationId: mongoose.Types.ObjectId | string,
  resourceLabel = 'resource',
): void {
  if (!recordOrganizationId || recordOrganizationId.toString() !== expectedOrganizationId.toString()) {
    throw new AppError(404, `The requested ${resourceLabel} was not found.`, 'NOT_FOUND')
  }
}

