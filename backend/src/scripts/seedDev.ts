/**
 * Local development sample data seeder ONLY.
 * Never run this script against production databases.
 */
import { connectToDatabase, disconnectFromDatabase } from '../config/database.js'
import { getEnv } from '../config/env.js'
import { logger } from '../config/logger.js'
import { DepartmentModel } from '../models/Department.js'
import { MembershipModel } from '../models/Membership.js'
import { OrganizationModel } from '../models/Organization.js'
import { PlanModel } from '../models/Plan.js'
import { ProjectModel } from '../models/Project.js'
import { ProjectMemberModel } from '../models/ProjectMember.js'
import { SubscriptionModel } from '../models/Subscription.js'
import { TaskModel } from '../models/Task.js'
import { TeamModel } from '../models/Team.js'
import { UserModel } from '../models/User.js'
import { hashPassword } from '../utils/crypto.js'

async function seed() {
  const env = getEnv()
  if (env.NODE_ENV === 'production') {
    throw new Error('Refusing to run development seed script in production.')
  }

  await connectToDatabase(env.MONGODB_URI)

  const defaultPassword = process.env.DEV_SEED_PASSWORD || 'DevSample#2026!'
  const passwordHash = await hashPassword(defaultPassword)

  const plan = await PlanModel.findOneAndUpdate(
    { code: 'enterprise-dev' },
    {
      $setOnInsert: {
        code: 'enterprise-dev',
        name: 'Enterprise Development Plan',
        description: 'Sample development plan',
        maxUsers: 250,
        maxProjects: 100,
        maxStorageMb: 10240,
        features: ['projects', 'tasks', 'exports', 'realtime'],
        isActive: true,
      },
    },
    { upsert: true, returnDocument: 'after' },
  )

  const org = await OrganizationModel.findOneAndUpdate(
    { slug: 'northstar-studio-dev' },
    {
      $setOnInsert: {
        name: 'Northstar Studio (Dev Sample)',
        slug: 'northstar-studio-dev',
        contactEmail: 'ops@northstar.example.test',
        status: 'active',
      },
    },
    { upsert: true, returnDocument: 'after' },
  )

  await SubscriptionModel.findOneAndUpdate(
    { organizationId: org._id },
    { $setOnInsert: { organizationId: org._id, planId: plan._id, status: 'active' } },
    { upsert: true },
  )

  const upsertUser = async (email: string, firstName: string, lastName: string) =>
    UserModel.findOneAndUpdate(
      { email },
      {
        $setOnInsert: {
          fullName: `${firstName} ${lastName}`,
          firstName,
          lastName,
          email,
          passwordHash,
          verified: true,
          isSuperadmin: false,
          accountStatus: 'active',
        },
      },
      { upsert: true, returnDocument: 'after' },
    )

  const adminUser = await upsertUser('admin.sample@example.test', 'Maya', 'Bennett')
  const managerUser = await upsertUser('manager.sample@example.test', 'Ari', 'Morgan')
  const employeeUser = await upsertUser('employee.sample@example.test', 'Sam', 'Rivera')

  const dept = await DepartmentModel.findOneAndUpdate(
    { organizationId: org._id, name: 'Engineering' },
    { $setOnInsert: { organizationId: org._id, name: 'Engineering', status: 'active' } },
    { upsert: true, returnDocument: 'after' },
  )

  const team = await TeamModel.findOneAndUpdate(
    { organizationId: org._id, name: 'Platform Core' },
    {
      $setOnInsert: {
        organizationId: org._id,
        departmentId: dept._id,
        name: 'Platform Core',
        status: 'active',
      },
    },
    { upsert: true, returnDocument: 'after' },
  )

  const adminMembership = await MembershipModel.findOneAndUpdate(
    { organizationId: org._id, userId: adminUser._id },
    {
      $setOnInsert: {
        organizationId: org._id,
        userId: adminUser._id,
        role: 'admin',
        designation: 'Organization Admin',
        status: 'active',
      },
    },
    { upsert: true, returnDocument: 'after' },
  )

  const managerMembership = await MembershipModel.findOneAndUpdate(
    { organizationId: org._id, userId: managerUser._id },
    {
      $setOnInsert: {
        organizationId: org._id,
        userId: managerUser._id,
        role: 'manager',
        designation: 'Engineering Manager',
        departmentId: dept._id,
        teamId: team._id,
        status: 'active',
      },
    },
    { upsert: true, returnDocument: 'after' },
  )

  const employeeMembership = await MembershipModel.findOneAndUpdate(
    { organizationId: org._id, userId: employeeUser._id },
    {
      $setOnInsert: {
        organizationId: org._id,
        userId: employeeUser._id,
        role: 'employee',
        designation: 'Software Engineer',
        departmentId: dept._id,
        teamId: team._id,
        managerMembershipId: managerMembership._id,
        status: 'active',
      },
    },
    { upsert: true, returnDocument: 'after' },
  )

  const project = await ProjectModel.findOneAndUpdate(
    { organizationId: org._id, name: 'Workspace Launch (Sample)' },
    {
      $setOnInsert: {
        organizationId: org._id,
        name: 'Workspace Launch (Sample)',
        description: 'Development sample project',
        priority: 'high',
        status: 'active',
        managerMembershipId: managerMembership._id,
        createdByMembershipId: adminMembership._id,
      },
    },
    { upsert: true, returnDocument: 'after' },
  )

  await ProjectMemberModel.findOneAndUpdate(
    { projectId: project._id, membershipId: employeeMembership._id },
    {
      $setOnInsert: {
        organizationId: org._id,
        projectId: project._id,
        membershipId: employeeMembership._id,
        assignmentRole: 'contributor',
      },
    },
    { upsert: true },
  )

  const existingTask = await TaskModel.findOne({ projectId: project._id })
  if (!existingTask) {
    await TaskModel.create({
      organizationId: org._id,
      projectId: project._id,
      title: 'Implement sample API integration',
      description: 'Sample development task',
      assigneeMembershipId: employeeMembership._id,
      creatorMembershipId: managerMembership._id,
      reviewerMembershipId: managerMembership._id,
      priority: 'medium',
      status: 'in_progress',
      startedAt: new Date(),
    })
  }

  logger.info('Development sample data seeded', {
    organizationId: org._id.toString(),
    sampleEmails: ['admin.sample@example.test', 'manager.sample@example.test', 'employee.sample@example.test'],
  })

  await disconnectFromDatabase()
}

seed().catch(async (error) => {
  logger.error('Development seed failed', { error })
  await disconnectFromDatabase()
  process.exit(1)
})

