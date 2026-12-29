import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createServer } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import mongoose from 'mongoose'
import { MongoMemoryServer } from 'mongodb-memory-server'
import type { AuthContext } from '../src/types/express.js'

// Opt in with RUN_FUNCTIONAL_LIVE_TESTS=1 and MONGOMS_SYSTEM_BINARY pointing to an installed mongod.
// No existing database is used.
test('course, project, task and report workflows on an isolated MongoDB', {
  timeout: 120_000, skip: process.env.RUN_FUNCTIONAL_LIVE_TESTS !== '1',
}, async () => {
  process.env.NODE_ENV = 'test'
  process.env.MONGOMS_RUNTIME_DOWNLOAD = 'false'
  process.env.STORAGE_DRIVER = 'local'
  const storage = await mkdtemp(path.join(os.tmpdir(), 'enterprise-functional-'))
  process.env.EXPORT_DIR = storage
  let mongo: MongoMemoryServer | undefined
  let server: ReturnType<typeof createServer> | undefined
  try {
    mongo = await MongoMemoryServer.create({ instance: { ip: '127.0.0.1' } })
    await mongoose.connect(mongo.getUri('functional_checks'))
    const { OrganizationModel } = await import('../src/models/Organization.js')
    const { UserModel } = await import('../src/models/User.js')
    const { MembershipModel } = await import('../src/models/Membership.js')
    const { ProjectModel } = await import('../src/models/Project.js')
    const { TaskModel } = await import('../src/models/Task.js')
    const { TaskDependencyModel } = await import('../src/models/TaskDependency.js')
    const { CourseModel } = await import('../src/models/Course.js')
    const { CourseRequestModel } = await import('../src/models/CourseRequest.js')
    const { DiscussionMessageModel } = await import('../src/models/DiscussionMessage.js')
    const { AuditLogModel } = await import('../src/models/AuditLog.js')
    const projects = await import('../src/services/projectService.js')
    const tasks = await import('../src/services/taskService.js')
    const courses = await import('../src/services/courseService.js')
    const organizations = await import('../src/services/organizationService.js')
    const platform = await import('../src/services/platformService.js')
    const platformWork = await import('../src/services/platformWorkService.js')
    const analytics = await import('../src/services/analyticsService.js')
    const discussions = await import('../src/services/discussionService.js')
    const exports = await import('../src/services/exportService.js')
    await Promise.all([CourseRequestModel.init(), UserModel.init(), MembershipModel.init()])

    const org = await OrganizationModel.create({ name: 'Test Organization', slug: 'test-organization' })
    const users = await UserModel.create(['Admin', 'Manager', 'OtherManager', 'Employee'].map((name) => ({
      fullName: name, firstName: name, email: `${name.toLowerCase()}@example.test`, passwordHash: 'fixture', verified: true,
    })))
    const members = await MembershipModel.create(users.map((user, index) => ({
      organizationId: org._id, userId: user._id,
      role: index === 0 ? 'admin' : index === 3 ? 'employee' : 'manager',
      courseDomains: index === 1 ? ['full_stack_development'] : [],
    })))
    const actor = (index: number): AuthContext => ({
      userId: users[index]!._id.toString(), fullName: users[index]!.fullName, email: users[index]!.email,
      role: members[index]!.role, organizationId: org._id.toString(), membershipId: members[index]!._id.toString(),
      membership: members[index], isSuperadmin: false,
    })
    const admin = actor(0)
    const manager = actor(1)
    const employee = actor(3)
    const orgId = org._id.toString()

    await assert.rejects(platform.createOrganization(admin, { name: 'Invalid plan', planId: new mongoose.Types.ObjectId().toString() }))
    assert.equal(await OrganizationModel.countDocuments({ name: 'Invalid plan' }), 0)
    await assert.rejects(projects.createProject(admin, orgId, { name: 'Invalid participants', participantMembershipIds: [new mongoose.Types.ObjectId().toString()] }))
    assert.equal(await ProjectModel.countDocuments({ name: 'Invalid participants' }), 0)
    await organizations.updateOrganizationMember(admin, orgId, members[1]!._id.toString(), { managerMembershipId: members[2]!._id.toString() })
    await assert.rejects(organizations.updateOrganizationMember(admin, orgId, members[2]!._id.toString(), { managerMembershipId: members[1]!._id.toString() }))

    const project = await projects.createProject(admin, orgId, {
      name: 'Workflow project', managerMembershipId: members[1]!._id.toString(), participantMembershipIds: [members[3]!._id.toString()],
    })
    const { ProjectMemberModel } = await import('../src/models/ProjectMember.js')
    await projects.updateProject(admin, orgId, project.id, { managerMembershipId: members[2]!._id.toString() })
    assert.equal(await ProjectMemberModel.countDocuments({ projectId: project.id, membershipId: members[1]!._id, assignmentRole: 'lead' }), 0)
    assert.equal(await ProjectMemberModel.countDocuments({ projectId: project.id, membershipId: members[2]!._id, assignmentRole: 'lead' }), 1)
    await projects.updateProject(admin, orgId, project.id, { managerMembershipId: members[1]!._id.toString() })
    const predecessor = await TaskModel.create({ organizationId: org._id, projectId: project.id, title: 'First' })
    const dependent = await TaskModel.create({ organizationId: org._id, projectId: project.id, title: 'Second', assigneeMembershipId: members[3]!._id })
    await TaskDependencyModel.create({ organizationId: org._id, projectId: project.id, predecessorTaskId: predecessor._id, dependentTaskId: dependent._id })
    await predecessor.updateOne({ deletedAt: new Date() })
    await assert.rejects(tasks.transitionTaskStatus(employee, dependent._id.toString(), 'in_progress'))

    const course = await CourseModel.create({ code: 'full_stack_development', name: 'Full Stack Development', priceAmount: 0 })
    const request = await courses.submitCourseRequest(employee, course._id.toString(), 1)
    await courses.assignCourseRequestManager(admin, orgId, request!.id, members[1]!._id.toString())
    const approved = await courses.decideCourseRequest(manager, request!.id, 'approve')
    assert.equal(approved!.status, 'approved')
    const secondCourse = await CourseModel.create({ code: 'data_analytics', name: 'Data Analytics', priceAmount: 0 })
    const next = await courses.submitCourseRequest(employee, secondCourse._id.toString(), 1)
    assert.equal(next!.status, 'pending_routing')
    await assert.rejects(courses.routeCourseRequestToOrganization(admin, request!.id, orgId))

    const declined = await CourseRequestModel.create({ courseId: course._id, employeeUserId: users[3]!._id, status: 'rejected', durationMonths: 1 })
    await assert.rejects(courses.routeCourseRequestToOrganization(admin, declined._id.toString(), orgId))

    await DiscussionMessageModel.insertMany(Array.from({ length: 105 }, (_, i) => ({
      organizationId: org._id, projectId: project.id, authorMembershipId: members[3]!._id,
      authorName: 'Employee', body: `Message ${i}`, createdAt: new Date(Date.now() + i),
    })))
    const olderMessages = await discussions.listProjectDiscussion(employee, orgId, project.id, { limit: 100, page: 2 })
    assert.equal(olderMessages.items.length, 5)
    assert.equal(olderMessages.pagination.total, 105)

    await AuditLogModel.insertMany(Array.from({ length: 105 }, () => ({
      scope: 'organization', organizationId: org._id, actorRole: 'employee', action: 'task.updated',
      targetType: 'task', targetId: dependent._id.toString(),
    })))
    const history = await tasks.getTaskHistory(employee, dependent._id.toString(), { limit: 100, page: 2 })
    assert.equal(history.items.length, 5)
    assert.equal(history.pagination.total, 105)

    await TaskModel.insertMany(Array.from({ length: 1001 }, (_, i) => ({
      organizationId: org._id, projectId: project.id, title: `Export task ${i}`, assigneeMembershipId: members[3]!._id,
      status: i === 0 ? 'completed' : i === 1 ? 'cancelled' : 'todo',
    })))
    const taskPage = await tasks.listProjectTasks(admin, orgId, project.id, { limit: 100, page: 11 })
    assert.equal(taskPage.items.length > 0, true)
    await ProjectModel.insertMany(Array.from({ length: 101 }, (_, i) => ({ organizationId: org._id, name: `Extra project ${i}` })))
    const projectPage = await projects.listOrganizationProjects(admin, orgId, { limit: 100, page: 2 })
    assert.equal(projectPage.items.length, 2)
    await MembershipModel.insertMany(Array.from({ length: 101 }, () => ({
      organizationId: org._id, userId: new mongoose.Types.ObjectId(), role: 'employee',
    })))
    const memberPage = await organizations.listOrganizationMembers(orgId, admin, { limit: 100, page: 2 })
    assert.equal(memberPage.items.length, 5)
    const job = await exports.createExportJob(admin, { scope: 'organization', organizationId: orgId, reportType: 'tasks', format: 'CSV' })
    const token = new URL(job.downloadUrl, 'http://localhost').searchParams.get('token')!
    const download = await exports.downloadExportJob(admin, job.id, token)
    assert.equal((download.buffer.toString('utf8').match(/Export task \d+/g) ?? []).length, 1001)
    const employeeStats = await analytics.getEmployeeDashboardAnalytics(employee)
    assert.equal(employeeStats.upcomingTasks.length > 0, true)
    assert.equal(employeeStats.upcomingTasks.every((task) => !['completed', 'cancelled'].includes(task.status)), true)

    await projects.softDeleteProject(admin, orgId, project.id)
    const visible = await platformWork.listPlatformTasks({})
    assert.equal(visible.items.length, 0)
    const afterDelete = await analytics.getEmployeeDashboardAnalytics(employee)
    assert.equal(afterDelete.upcomingTasks.length, 0, 'Tasks in deleted projects should not remain upcoming')
    const stats = await analytics.getEmployeeDashboardAnalytics(employee)
    assert.equal(stats.upcomingTasks.some((task) => task.status === 'completed' || task.status === 'cancelled'), false)

    const { createApp } = await import('../src/app.js')
    server = createServer(createApp())
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    assert.ok(address && typeof address !== 'string')
    const health = await fetch(`http://127.0.0.1:${address.port}/api/health`)
    assert.equal(health.status, 200)
  } finally {
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()))
    await mongoose.disconnect()
    await mongo?.stop()
    if (path.dirname(path.resolve(storage)) === path.resolve(os.tmpdir()) && path.basename(storage).startsWith('enterprise-functional-')) {
      await rm(storage, { recursive: true, force: true })
    }
  }
})
