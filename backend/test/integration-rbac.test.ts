import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import { createServer, type Server as HttpServer } from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { inflateRawSync, inflateSync } from 'node:zlib'
import ExcelJS from 'exceljs'
import jwt from 'jsonwebtoken'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'
import request from 'supertest'
import WebSocket from 'ws'
import { createApp } from '../src/app.js'
import { CourseModel } from '../src/models/Course.js'
import { InvitationModel } from '../src/models/Invitation.js'
import { MembershipModel } from '../src/models/Membership.js'
import { PasswordResetOtpModel } from '../src/models/PasswordResetOtp.js'
import { PlatformSettingsModel } from '../src/models/PlatformSettings.js'
import { RefreshSessionModel } from '../src/models/RefreshSession.js'
import { UserModel } from '../src/models/User.js'
import { attachSocketServer } from '../src/realtime/socketServer.js'
import { emitUserEvent } from '../src/services/auditService.js'
import { generateNumericOtp, hashPassword, sha256Hex } from '../src/utils/crypto.js'

let mongod: MongoMemoryServer | undefined
let app: ReturnType<typeof createApp>
let realtimeServer: HttpServer | undefined
let tempDir: string

const SUPERADMIN_EMAIL = 'superadmin@enterprise.test'
const SUPERADMIN_PASS = 'Sup3rAdmin!Strong#2026'

function findLocalMongodBinary(): string | undefined {
  const candidates = [
    process.env.MONGOMS_SYSTEM_BINARY,
    'C:\\Program Files\\MongoDB\\Server\\8.2\\bin\\mongod.exe',
    'C:\\Program Files\\MongoDB\\Server\\8.0\\bin\\mongod.exe',
    'C:\\Program Files\\MongoDB\\Server\\7.0\\bin\\mongod.exe',
  ].filter((p): p is string => Boolean(p))
  return candidates.find((p) => existsSync(p))
}

before(async () => {
  tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'enterprise-backend-test-'))
  process.env.NODE_ENV = 'test'
  process.env.DISABLE_RATE_LIMIT = 'true'
  process.env.JWT_SECRET = 'test-access-secret-with-more-than-thirty-two-chars'
  process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-with-more-than-thirty-two-chars'
  process.env.UPLOAD_DIR = path.join(tempDir, 'uploads')
  process.env.EXPORT_DIR = path.join(tempDir, 'exports')
  process.env.FRONTEND_URL = 'http://localhost:5173'
  process.env.SMTP_HOST = ''
  process.env.SMTP_USER = ''
  process.env.SMTP_PASS = ''

  const systemBinary = findLocalMongodBinary()
  mongod = await MongoMemoryServer.create(
    systemBinary ? { binary: { systemBinary } } : undefined,
  )
  await mongoose.connect(mongod.getUri())

  await PlatformSettingsModel.create({
    key: 'default',
    organizationSignup: 'invite-only',
  })
  await CourseModel.create({
    code: 'full_stack_development',
    name: 'Full Stack Development',
    priceAmount: 0,
    currency: 'INR',
    isActive: true,
    sortOrder: 1,
  })

  await UserModel.create({
    fullName: 'Platform Superadmin',
    firstName: 'Platform',
    lastName: 'Superadmin',
    email: SUPERADMIN_EMAIL,
    passwordHash: await hashPassword(SUPERADMIN_PASS),
    verified: true,
    isSuperadmin: true,
    accountStatus: 'active',
  })

  app = createApp()
  realtimeServer = createServer(app)
  attachSocketServer(realtimeServer)
  await new Promise<void>((resolve) => realtimeServer!.listen(0, '127.0.0.1', resolve))
})

after(async () => {
  if (realtimeServer?.listening) {
    await new Promise<void>((resolve, reject) =>
      realtimeServer!.close((error) => (error ? reject(error) : resolve())),
    )
  }
  await mongoose.disconnect()
  if (mongod) await mongod.stop()
  await fs.rm(tempDir, { recursive: true, force: true })
})

async function loginAgent(email: string, password: string) {
  const agent = request.agent(app)
  const res = await agent.post('/api/auth/login').send({ email, password })
  assert.equal(res.status, 200, `Login failed for ${email}: ${JSON.stringify(res.body)}`)
  return { agent, user: res.body.user }
}

function waitForSocketPacket(
  socket: WebSocket,
  predicate: (packet: string) => boolean,
  description = 'Socket.IO packet',
): Promise<string> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      socket.off('message', onMessage)
      reject(new Error(`Timed out waiting for ${description}.`))
    }, 5000)
    const onMessage = (data: WebSocket.RawData) => {
      const packet = data.toString()
      if (!predicate(packet)) return
      clearTimeout(timeout)
      socket.off('message', onMessage)
      resolve(packet)
    }
    socket.on('message', onMessage)
  })
}

function readZipEntry(archive: Buffer, entryName: string): Buffer {
  const endRecord = archive.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  assert.notEqual(endRecord, -1, 'Expected a valid ZIP archive')
  const entryCount = archive.readUInt16LE(endRecord + 10)
  let directoryOffset = archive.readUInt32LE(endRecord + 16)
  for (let index = 0; index < entryCount; index += 1) {
    assert.equal(archive.readUInt32LE(directoryOffset), 0x02014b50)
    const compressionMethod = archive.readUInt16LE(directoryOffset + 10)
    const compressedSize = archive.readUInt32LE(directoryOffset + 20)
    const nameLength = archive.readUInt16LE(directoryOffset + 28)
    const extraLength = archive.readUInt16LE(directoryOffset + 30)
    const commentLength = archive.readUInt16LE(directoryOffset + 32)
    const localHeaderOffset = archive.readUInt32LE(directoryOffset + 42)
    const name = archive.toString('utf8', directoryOffset + 46, directoryOffset + 46 + nameLength)
    if (name === entryName) {
      assert.equal(archive.readUInt32LE(localHeaderOffset), 0x04034b50)
      const localNameLength = archive.readUInt16LE(localHeaderOffset + 26)
      const localExtraLength = archive.readUInt16LE(localHeaderOffset + 28)
      const contentStart = localHeaderOffset + 30 + localNameLength + localExtraLength
      const content = archive.subarray(contentStart, contentStart + compressedSize)
      if (compressionMethod === 0) return content
      if (compressionMethod === 8) return inflateRawSync(content)
      throw new Error(`Unsupported ZIP compression method: ${compressionMethod}`)
    }
    directoryOffset += 46 + nameLength + extraLength + commentLength
  }
  throw new Error(`ZIP entry not found: ${entryName}`)
}

function extractPdfContent(pdf: Buffer): string {
  const source = pdf.toString('latin1')
  const decodedStreams: string[] = []
  for (const match of source.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    const stream = Buffer.from(match[1]!, 'latin1')
    try {
      decodedStreams.push(inflateSync(stream).toString('latin1'))
    } catch {
      decodedStreams.push(stream.toString('latin1'))
    }
  }
  return decodedStreams
    .join('\n')
    .replace(/<([\da-fA-F]+)>/g, (_match, hex: string) => Buffer.from(hex, 'hex').toString('latin1'))
}

test('health check, JSON 404, CSRF protection, and mass-assignment guard', async () => {
  const health = await request(app).get('/api/health')
  assert.equal(health.status, 200)
  assert.deepEqual(health.body, { status: 'ok', database: 'connected' })

  const missing = await request(app).get('/api/does-not-exist')
  assert.equal(missing.status, 404)

  // Browser-originated POST without CSRF token must fail with 403
  const blockedCsrf = await request(app)
    .post('/api/auth/login')
    .set('Origin', 'http://localhost:5173')
    .send({ email: SUPERADMIN_EMAIL, password: SUPERADMIN_PASS })
  assert.equal(blockedCsrf.status, 403)

  // Valid CSRF flow
  const agent = request.agent(app)
  const csrfRes = await agent.get('/api/auth/csrf-token')
  assert.equal(csrfRes.status, 200)
  const csrfCookie = csrfRes.headers['set-cookie']?.find((c: string) => c.startsWith('csrfToken='))
  assert.ok(csrfCookie)
  assert.match(csrfCookie, /Path=\//)

  const okLogin = await agent
    .post('/api/auth/login')
    .set('Origin', 'http://localhost:5173')
    .set('X-CSRF-Token', csrfRes.body.csrfToken)
    .send({ email: SUPERADMIN_EMAIL, password: SUPERADMIN_PASS })
  assert.equal(okLogin.status, 200)
  assert.equal(okLogin.body.user.role, 'superadmin')

  // Mass-assignment attempt on registration rejected
  const badRegister = await request(app).post('/api/auth/register').send({
    fullName: 'Attacker',
    email: 'attacker@example.test',
    password: 'StrongPassword#2026',
    role: 'superadmin',
  })
  assert.equal(badRegister.status, 400)

  // Invite-only policy blocks uninvited public registration
  const uninvited = await request(app).post('/api/auth/register').send({
    fullName: 'Uninvited Employee',
    email: 'uninvited@example.test',
    password: 'StrongPassword#2026',
  })
  assert.equal(uninvited.status, 403)
})

test('refresh token rotation detects replay and revokes session family', async () => {
  const agent = request.agent(app)
  const csrfRes = await agent.get('/api/auth/csrf-token')
  assert.equal(csrfRes.status, 200)
  const csrfToken = csrfRes.body.csrfToken as string
  const loginRes = await agent
    .post('/api/auth/login')
    .set('X-CSRF-Token', csrfToken)
    .send({ email: SUPERADMIN_EMAIL, password: SUPERADMIN_PASS })
  assert.equal(loginRes.status, 200)

  const firstCookies = loginRes.headers['set-cookie'] as unknown as string[]
  const firstRefreshCookie = firstCookies.find((c) => c.startsWith('refreshToken='))
  assert.ok(firstRefreshCookie)

  const refresh1 = await agent.post('/api/auth/refresh').set('X-CSRF-Token', csrfToken).send({})
  assert.equal(refresh1.status, 200)

  // Replay old refresh token in a fresh request -> triggers family revocation
  const replayAgent = request.agent(app)
  const replayCsrf = await replayAgent.get('/api/auth/csrf-token')
  const replayCsrfCookie = (replayCsrf.headers['set-cookie'] as string[]).find((cookie) =>
    cookie.startsWith('csrfToken='),
  )
  assert.ok(replayCsrfCookie)
  const replayRes = await replayAgent
    .post('/api/auth/refresh')
    .set('X-CSRF-Token', replayCsrf.body.csrfToken as string)
    .set('Cookie', [replayCsrfCookie.split(';')[0]!, firstRefreshCookie.split(';')[0]!].join('; '))
    .send({})
  assert.equal(replayRes.status, 401)

  // Subsequent refresh with rotated cookie also fails because entire family was revoked
  const afterReplay = await agent
    .post('/api/auth/refresh')
    .set('X-CSRF-Token', csrfToken)
    .send({})
  assert.equal(afterReplay.status, 401)
})

test('logout revokes a rotated refresh family and its access tokens', async () => {
  const ownerAgent = request.agent(app)
  const csrfRes = await ownerAgent.get('/api/auth/csrf-token')
  assert.equal(csrfRes.status, 200)
  const csrfToken = csrfRes.body.csrfToken as string
  const loginRes = await ownerAgent
    .post('/api/auth/login')
    .set('X-CSRF-Token', csrfToken)
    .send({ email: SUPERADMIN_EMAIL, password: SUPERADMIN_PASS })
  assert.equal(loginRes.status, 200)

  const cookies = loginRes.headers['set-cookie'] as unknown as string[]
  const accessCookie = cookies.find((cookie) => cookie.startsWith('accessToken='))
  const originalRefreshCookie = cookies.find((cookie) => cookie.startsWith('refreshToken='))
  assert.ok(accessCookie)
  assert.ok(originalRefreshCookie)
  const originalRefresh = originalRefreshCookie.split(';')[0]!
  const originalSession = await RefreshSessionModel.findOne({
    tokenHash: sha256Hex(originalRefresh.slice('refreshToken='.length)),
  })
  assert.ok(originalSession)

  const attackerAgent = request.agent(app)
  const attackerCsrf = await attackerAgent.get('/api/auth/csrf-token')
  const attackerCsrfCookie = (attackerCsrf.headers['set-cookie'] as string[]).find((cookie) =>
    cookie.startsWith('csrfToken='),
  )
  assert.ok(attackerCsrfCookie)
  const attackerRefresh = await attackerAgent
    .post('/api/auth/refresh')
    .set('X-CSRF-Token', attackerCsrf.body.csrfToken as string)
    .set('Cookie', [attackerCsrfCookie.split(';')[0]!, originalRefresh].join('; '))
    .send({})
  assert.equal(attackerRefresh.status, 200)
  const successorCookie = (attackerRefresh.headers['set-cookie'] as string[]).find((cookie) =>
    cookie.startsWith('refreshToken='),
  )
  assert.ok(successorCookie)
  const successorSession = await RefreshSessionModel.findOne({
    tokenHash: sha256Hex(successorCookie.split(';')[0]!.slice('refreshToken='.length)),
  })
  assert.ok(successorSession)
  assert.equal(successorSession.absoluteExpiresAt.getTime(), originalSession.absoluteExpiresAt.getTime())
  assert.ok(successorSession.expiresAt <= successorSession.absoluteExpiresAt)

  const logout = await ownerAgent
    .post('/api/auth/logout')
    .set('X-CSRF-Token', csrfToken)
    .send({})
  assert.equal(logout.status, 200)

  const accessReplay = await request(app)
    .get('/api/auth/me')
    .set('Cookie', accessCookie.split(';')[0]!)
  assert.equal(accessReplay.status, 401)

  const successorReplay = await attackerAgent
    .post('/api/auth/refresh')
    .set('X-CSRF-Token', attackerCsrf.body.csrfToken as string)
    .set('Cookie', [attackerCsrfCookie.split(';')[0]!, successorCookie.split(';')[0]!].join('; '))
    .send({})
  assert.equal(successorReplay.status, 401)
  assert.equal(
    await RefreshSessionModel.countDocuments({
      familyId: originalSession.familyId,
      revokedAt: { $exists: false },
    }),
    0,
  )
})

test('legacy access tokens can refresh without losing the refresh cookie', async () => {
  const agent = request.agent(app)
  const csrfRes = await agent.get('/api/auth/csrf-token')
  const csrfToken = csrfRes.body.csrfToken as string
  const csrfCookie = (csrfRes.headers['set-cookie'] as string[]).find((cookie) =>
    cookie.startsWith('csrfToken='),
  )
  assert.ok(csrfCookie)

  const login = await agent
    .post('/api/auth/login')
    .set('X-CSRF-Token', csrfToken)
    .send({ email: SUPERADMIN_EMAIL, password: SUPERADMIN_PASS })
  assert.equal(login.status, 200)
  const refreshCookie = (login.headers['set-cookie'] as string[]).find((cookie) =>
    cookie.startsWith('refreshToken='),
  )
  assert.ok(refreshCookie)
  assert.ok(process.env.JWT_SECRET)
  const user = await UserModel.findOne({ email: SUPERADMIN_EMAIL })
  assert.ok(user)
  const legacyAccessToken = jwt.sign(
    { sub: user._id.toString(), jti: 'legacy-access-token', isSuperadmin: true },
    process.env.JWT_SECRET,
    { algorithm: 'HS256', expiresIn: '15m' },
  )

  const legacyRequest = await request(app)
    .get('/api/auth/me')
    .set(
      'Cookie',
      [
        csrfCookie.split(';')[0]!,
        `accessToken=${legacyAccessToken}`,
        refreshCookie.split(';')[0]!,
      ].join('; '),
    )
  assert.equal(legacyRequest.status, 401)
  assert.equal(legacyRequest.headers['set-cookie'], undefined)

  const refreshed = await agent.post('/api/auth/refresh').set('X-CSRF-Token', csrfToken).send({})
  assert.equal(refreshed.status, 200)
})

test('end-to-end multi-org hierarchy, invitations, isolation, workflow, attachments, and exports', async () => {
  const { agent: superAgent } = await loginAgent(SUPERADMIN_EMAIL, SUPERADMIN_PASS)

  // 1. Superadmin creates Org A and Org B with Admin invitations
  const createOrgA = await superAgent.post('/api/platform/organizations').send({
    name: 'Northstar Studio',
    adminEmail: 'admin.a@example.test',
    adminFirstName: 'Maya',
    adminLastName: 'Bennett',
  })
  assert.equal(createOrgA.status, 201)
  const orgAId = createOrgA.body.organization.id
  const adminAToken = createOrgA.body.adminInvitation.devSetupToken as string
  assert.ok(adminAToken)

  const createOrgB = await superAgent.post('/api/platform/organizations').send({
    name: 'Cedar Labs',
    adminEmail: 'admin.b@example.test',
    adminFirstName: 'Jonah',
    adminLastName: 'Reed',
  })
  assert.equal(createOrgB.status, 201)
  const orgBId = createOrgB.body.organization.id
  const adminBToken = createOrgB.body.adminInvitation.devSetupToken as string

  // Invitation token is stored hashed only
  const invDoc = await InvitationModel.findOne({ email: 'admin.a@example.test' }).select('+tokenHash')
  assert.ok(invDoc)
  assert.notEqual(invDoc.tokenHash, adminAToken)
  assert.equal(invDoc.tokenHash, sha256Hex(adminAToken))

  // 2. Verify and accept Admin A & Admin B invitations; replay must fail
  const verifyA = await request(app).get(`/api/invitations/verify?token=${adminAToken}`)
  assert.equal(verifyA.status, 200)
  assert.equal(verifyA.body.invitation.role, 'admin')

  const acceptA = await request(app).post('/api/invitations/accept').send({
    token: adminAToken,
    temporaryPassword: createOrgA.body.adminInvitation.devTemporaryPassword,
    fullName: 'Maya Bennett',
    password: 'MayaPassword#2026',
  })
  assert.equal(acceptA.status, 201)

  const replayInvite = await request(app).post('/api/invitations/accept').send({
    token: adminAToken,
    fullName: 'Attacker',
    password: 'MayaPassword#2026',
  })
  assert.equal(replayInvite.status, 400)

  const acceptB = await request(app).post('/api/invitations/accept').send({
    token: adminBToken,
    temporaryPassword: createOrgB.body.adminInvitation.devTemporaryPassword,
    fullName: 'Jonah Reed',
    password: 'JonahPassword#2026',
  })
  assert.equal(acceptB.status, 201)

  const { agent: adminAAgent } = await loginAgent('admin.a@example.test', 'MayaPassword#2026')
  const { agent: adminBAgent } = await loginAgent('admin.b@example.test', 'JonahPassword#2026')

  // 3. Cross-tenant check: Admin B cannot access Org A
  const crossOrgMembers = await adminBAgent.get(`/api/organizations/${orgAId}/members`)
  assert.equal(crossOrgMembers.status, 403)

  // 4. Admin A creates department, invites Manager A1, Manager A2, and Employee A1 (reporting to A1)
  const deptRes = await adminAAgent
    .post(`/api/organizations/${orgAId}/departments`)
    .send({ name: 'Engineering' })
  assert.equal(deptRes.status, 201)
  const deptId = deptRes.body.department.id

  const inviteMgr1 = await adminAAgent.post(`/api/organizations/${orgAId}/invitations`).send({
    email: 'mgr1.a@example.test',
    firstName: 'Ari',
    lastName: 'Morgan',
    role: 'manager',
    courseDomains: ['full_stack_development'],
    departmentId: deptId,
  })
  assert.equal(inviteMgr1.status, 201)

  const inviteMgr2 = await adminAAgent.post(`/api/organizations/${orgAId}/invitations`).send({
    email: 'mgr2.a@example.test',
    firstName: 'Noor',
    lastName: 'Patel',
    role: 'manager',
    courseDomains: ['full_stack_development'],
    departmentId: deptId,
  })
  assert.equal(inviteMgr2.status, 201)

  await request(app).post('/api/invitations/accept').send({
    token: inviteMgr1.body.invitation.devSetupToken,
    temporaryPassword: inviteMgr1.body.invitation.devTemporaryPassword,
    fullName: 'Ari Morgan',
    password: 'Manager1Password#2026',
  })
  await request(app).post('/api/invitations/accept').send({
    token: inviteMgr2.body.invitation.devSetupToken,
    temporaryPassword: inviteMgr2.body.invitation.devTemporaryPassword,
    fullName: 'Noor Patel',
    password: 'Manager2Password#2026',
  })

  const { agent: mgr1Agent } = await loginAgent('mgr1.a@example.test', 'Manager1Password#2026')
  const { agent: mgr2Agent } = await loginAgent('mgr2.a@example.test', 'Manager2Password#2026')

  // Only organization admins can invite managers.
  const mgrCannotInviteMgr = await mgr1Agent
    .post(`/api/organizations/${orgAId}/invitations`)
    .send({ email: 'other.mgr@example.test', role: 'manager' })
  assert.equal(mgrCannotInviteMgr.status, 403)

  // Create an employee fixture directly; employee org-invitation onboarding is out of scope here.
  const membersRes = await adminAAgent.get(`/api/organizations/${orgAId}/members`)
  assert.equal(membersRes.status, 200)
  const mgr1Member = membersRes.body.items.find((m: { email: string }) => m.email === 'mgr1.a@example.test')
  assert.ok(mgr1Member)
  const employeeUser = await UserModel.create({
    fullName: 'Sam Rivera',
    firstName: 'Sam',
    lastName: 'Rivera',
    email: 'emp1.a@example.test',
    passwordHash: await hashPassword('Employee1Password#2026'),
    verified: true,
    isSuperadmin: false,
    accountStatus: 'active',
  })
  const employeeMembership = await MembershipModel.create({
    organizationId: orgAId,
    userId: employeeUser._id,
    role: 'employee',
    designation: 'Software Engineer',
    managerMembershipId: mgr1Member.membershipId,
    departmentId: deptId,
    status: 'active',
  })
  const emp1Member = { membershipId: employeeMembership._id.toString() }
  const { agent: emp1Agent } = await loginAgent('emp1.a@example.test', 'Employee1Password#2026')

  // Manager A2 (not Employee A1's manager) cannot restrict Employee A1
  const mgr2RestrictEmp1 = await mgr2Agent
    .post(`/api/manager/team/${emp1Member.membershipId}/access`)
    .send({ action: 'restrict', reason: 'Out of scope' })
  assert.equal(mgr2RestrictEmp1.status, 403)

  // 5. Manager A1 creates a project and tasks with dependencies
  const projRes = await adminAAgent.post(`/api/organizations/${orgAId}/projects`).send({
    name: 'Core API Rollout',
    priority: 'high',
    managerMembershipId: mgr1Member.membershipId,
  })
  assert.equal(projRes.status, 201)
  const projectId = projRes.body.project.id

  // Admin B cannot read Org A's project (masked 404 without leaking existence)
  const crossProject = await adminBAgent.get(`/api/projects/${projectId}`)
  assert.equal(crossProject.status, 404)

  // Formula-like title to test CSV formula-injection neutralization later
  const task1Res = await mgr1Agent.post(`/api/projects/${projectId}/tasks`).send({
    title: '=SUM(1,2) Security Task',
    assigneeMembershipId: emp1Member.membershipId,
    priority: 'high',
    deadline: new Date(Date.now() + 2 * 86_400_000).toISOString(),
  })
  assert.equal(task1Res.status, 201)
  const task1Id = task1Res.body.task.id

  const task2Res = await mgr1Agent.post(`/api/projects/${projectId}/tasks`).send({
    title: 'Dependent Task',
    assigneeMembershipId: emp1Member.membershipId,
    priority: 'medium',
    deadline: new Date(Date.now() - 86_400_000).toISOString(),
  })
  assert.equal(task2Res.status, 201)
  const task2Id = task2Res.body.task.id

  // Task 2 depends on Task 1
  const depRes = await mgr1Agent
    .post(`/api/tasks/${task2Id}/dependencies`)
    .send({ predecessorTaskId: task1Id })
  assert.equal(depRes.status, 201)

  // Cycle check: Task 1 cannot depend on Task 2
  const cycleRes = await mgr1Agent
    .post(`/api/tasks/${task1Id}/dependencies`)
    .send({ predecessorTaskId: task2Id })
  assert.equal(cycleRes.status, 400)

  // Predecessor blocking: Employee cannot start Task 2 until Task 1 is completed
  const blockedStart = await emp1Agent
    .patch(`/api/tasks/${task2Id}/status`)
    .send({ status: 'in_progress' })
  assert.equal(blockedStart.status, 409)

  // Employee cannot modify deadline or priority
  const empEditPriority = await emp1Agent
    .patch(`/api/tasks/${task1Id}`)
    .send({ priority: 'low' })
  assert.equal(empEditPriority.status, 403)

  // Employee starts Task 1 and submits for review
  assert.equal(
    (await emp1Agent.patch(`/api/tasks/${task1Id}/status`).send({ status: 'in_progress' })).status,
    200,
  )
  assert.equal(
    (await emp1Agent.patch(`/api/tasks/${task1Id}/status`).send({ status: 'review' })).status,
    200,
  )

  // Employee cannot approve their own task
  const empSelfApprove = await emp1Agent
    .patch(`/api/tasks/${task1Id}/status`)
    .send({ status: 'completed' })
  assert.equal(empSelfApprove.status, 403)

  // Manager A1 requests changes, Employee resubmits, Manager approves
  assert.equal(
    (
      await mgr1Agent
        .patch(`/api/tasks/${task1Id}/status`)
        .send({ status: 'changes_requested', comment: 'Add unit tests' })
    ).status,
    200,
  )
  assert.equal(
    (await emp1Agent.patch(`/api/tasks/${task1Id}/status`).send({ status: 'in_progress' })).status,
    200,
  )
  assert.equal(
    (await emp1Agent.patch(`/api/tasks/${task1Id}/status`).send({ status: 'review' })).status,
    200,
  )
  assert.equal(
    (
      await mgr1Agent
        .patch(`/api/tasks/${task1Id}/status`)
        .send({ status: 'completed', comment: 'Looks great' })
    ).status,
    200,
  )

  // Now Task 2 can start
  assert.equal(
    (await emp1Agent.patch(`/api/tasks/${task2Id}/status`).send({ status: 'in_progress' })).status,
    200,
  )

  // 6. Attachments: Employee uploads valid PNG, Admin B cannot download it
  const pngBuffer = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00])
  const uploadRes = await emp1Agent
    .post(`/api/tasks/${task1Id}/attachments`)
    .attach('file', pngBuffer, { filename: 'evidence.png', contentType: 'image/png' })
  assert.equal(uploadRes.status, 201)
  const attachmentId = uploadRes.body.attachment.id

  const dlOwn = await emp1Agent.get(`/api/attachments/${attachmentId}/download`)
  assert.equal(dlOwn.status, 200)

  const dlCrossTenant = await adminBAgent.get(`/api/attachments/${attachmentId}/download`)
  assert.equal(dlCrossTenant.status, 404)

  // Project documents use the same private storage and scoped download authorization.
  const projectDocUpload = await adminAAgent
    .post(`/api/projects/${projectId}/attachments`)
    .attach('file', pngBuffer, { filename: 'project-brief.png', contentType: 'image/png' })
  assert.equal(projectDocUpload.status, 201)
  const projectAttachmentId = projectDocUpload.body.attachment.id as string
  const projectDocs = await adminAAgent.get(`/api/projects/${projectId}/attachments`)
  assert.equal(projectDocs.status, 200)
  assert.equal(projectDocs.body.items[0].id, projectAttachmentId)
  assert.equal((await adminAAgent.get(`/api/attachments/${projectAttachmentId}/download`)).status, 200)
  assert.equal((await adminBAgent.get(`/api/attachments/${projectAttachmentId}/download`)).status, 404)
  assert.deepEqual(
    (await adminAAgent.delete(`/api/projects/${projectId}/attachments/${projectAttachmentId}`)).body,
    { ok: true },
  )
  assert.equal((await adminAAgent.get(`/api/projects/${projectId}/attachments`)).body.items.length, 0)

  // 7. Exports: CSV formula injection neutralized & cross-tenant export blocked
  const exportRes = await adminAAgent
    .post(`/api/organizations/${orgAId}/reports`)
    .send({
      reportType: 'tasks',
      format: 'CSV',
      from: new Date().toISOString().slice(0, 10),
      to: new Date().toISOString().slice(0, 10),
    })
  assert.equal(exportRes.status, 201)
  const downloadPath = exportRes.body.downloadUrl as string

  const csvRes = await adminAAgent.get(downloadPath)
  assert.equal(csvRes.status, 200)
  assert.match(csvRes.text, /'=SUM\(1,2\) Security Task/)
  assert.match(csvRes.text, /Completion rate/)
  assert.match(csvRes.text, /Overdue tasks,1/)
  assert.match(csvRes.text, /On-time rate,100%/)

  const crossExportRes = await adminBAgent.get(downloadPath)
  assert.equal(crossExportRes.status, 403)

  const managerExport = await mgr1Agent.post('/api/manager/reports').send({
    reportType: 'tasks',
    format: 'CSV',
    from: new Date().toISOString().slice(0, 10),
    to: new Date().toISOString().slice(0, 10),
  })
  assert.equal(managerExport.status, 201)
  const managerCsv = await mgr1Agent.get(managerExport.body.downloadUrl as string)
  assert.equal(managerCsv.status, 200)
  assert.match(managerCsv.text, /Overdue tasks,1/)

  const employeeExport = await emp1Agent.post('/api/employee/reports').send({
    format: 'CSV',
    from: new Date().toISOString().slice(0, 10),
    to: new Date().toISOString().slice(0, 10),
  })
  assert.equal(employeeExport.status, 201)
  const employeeCsv = await emp1Agent.get(employeeExport.body.downloadUrl as string)
  assert.equal(employeeCsv.status, 200)
  assert.match(employeeCsv.text, /Completion rate/)

  const invalidRange = await adminAAgent.post(`/api/organizations/${orgAId}/reports`).send({
    reportType: 'tasks',
    format: 'CSV',
    from: '2026-12-31',
    to: '2026-12-01',
  })
  assert.equal(invalidRange.status, 400)

  const futureFrom = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10)
  const futureTo = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10)
  const emptyWindowExport = await adminAAgent.post(`/api/organizations/${orgAId}/reports`).send({
    reportType: 'tasks',
    format: 'CSV',
    from: futureFrom,
    to: futureTo,
  })
  assert.equal(emptyWindowExport.status, 201)
  const emptyWindowCsv = await adminAAgent.get(emptyWindowExport.body.downloadUrl as string)
  assert.equal(emptyWindowCsv.status, 200)
  assert.doesNotMatch(emptyWindowCsv.text, /Security Task|Dependent Task/)

  // 8. Manager A1 restricts Employee A1 -> sessions revoked & /me rejected immediately
  const restrictRes = await mgr1Agent
    .post(`/api/manager/team/${emp1Member.membershipId}/access`)
    .send({ action: 'restrict', reason: 'Leave of absence' })
  assert.equal(restrictRes.status, 200)

  const empMeWhileRestricted = await emp1Agent.get('/api/auth/me')
  assert.equal(empMeWhileRestricted.status, 403)

  const empRefreshWhileRestricted = await emp1Agent.post('/api/auth/refresh').send({})
  assert.equal(empRefreshWhileRestricted.status, 401)

  // Unrestrict restores access
  await mgr1Agent
    .post(`/api/manager/team/${emp1Member.membershipId}/access`)
    .send({ action: 'unrestrict' })

  const { agent: emp1ReLogin } = await loginAgent('emp1.a@example.test', 'Employee1Password#2026')
  assert.equal((await emp1ReLogin.get('/api/auth/me')).status, 200)

  // 9. Password reset OTP: attempt limit + single-use resetToken + session revocation
  const empUser = await UserModel.findOne({ email: 'emp1.a@example.test' })
  assert.ok(empUser)
  const otpCode = generateNumericOtp(6)
  await PasswordResetOtpModel.create({
    userId: empUser._id,
    email: empUser.email,
    otpHash: sha256Hex(`${empUser.email}:${otpCode}`),
    attempts: 0,
    maxAttempts: 5,
    expiresAt: new Date(Date.now() + 10 * 60 * 1000),
  })

  // Wrong code increments attempts
  const badOtp = await request(app)
    .post('/api/auth/verify-reset-code')
    .send({ email: 'emp1.a@example.test', code: '000000' })
  assert.equal(badOtp.status, 400)

  // Valid code returns single-use resetToken
  const goodOtp = await request(app)
    .post('/api/auth/verify-reset-code')
    .send({ email: 'emp1.a@example.test', code: otpCode })
  assert.equal(goodOtp.status, 200)
  const resetToken = goodOtp.body.resetToken as string
  assert.equal(resetToken.length, 64)

  const resetDone = await request(app)
    .post('/api/auth/reset-password')
    .send({ token: resetToken, password: 'Employee1NewPass#2026' })
  assert.equal(resetDone.status, 200)

  // Replay resetToken fails
  const resetReplay = await request(app)
    .post('/api/auth/reset-password')
    .send({ token: resetToken, password: 'AnotherPass#2026' })
  assert.equal(resetReplay.status, 400)

  // Refresh sessions were revoked
  const activeSessions = await RefreshSessionModel.countDocuments({
    userId: empUser._id,
    revokedAt: { $exists: false },
  })
  assert.equal(activeSessions, 0)

  // Verify Org B isolation count
  const orgBProjects = await adminBAgent.get(`/api/organizations/${orgBId}/projects`)
  assert.equal(orgBProjects.status, 200)
  assert.equal(orgBProjects.body.items.length, 0)

  // All report formats return downloadable files with the expected media types.
  const expectedMimeTypes: Record<string, string> = {
    PDF: 'application/pdf',
    CSV: 'text/csv; charset=utf-8',
    Excel: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    Word: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    TXT: 'text/plain; charset=utf-8',
  }
  for (const format of ['PDF', 'CSV', 'Excel', 'Word', 'TXT']) {
    const exportJob = await adminAAgent.post(`/api/organizations/${orgAId}/reports`).send({
      reportType: 'tasks',
      format,
      from: new Date().toISOString().slice(0, 10),
      to: new Date().toISOString().slice(0, 10),
    })
    assert.equal(exportJob.status, 201, `${format} export creation failed`)
    const file = await adminAAgent
      .get(exportJob.body.downloadUrl as string)
      .buffer(true)
      .parse((response, callback) => {
        const chunks: Buffer[] = []
        response.on('data', (chunk: Buffer | string) => chunks.push(Buffer.from(chunk)))
        response.on('end', () => callback(null, Buffer.concat(chunks)))
      })
    assert.equal(file.status, 200, `${format} export download failed`)
    assert.equal(file.headers['content-type'], expectedMimeTypes[format])
    assert.ok(Number(file.headers['content-length']) > 100, `${format} export should have content`)
    if (format === 'CSV' || format === 'TXT') {
      const textContent = (file.body as Buffer).toString('utf8')
      assert.match(textContent, /Completion rate/)
      assert.match(textContent, /Overdue tasks/)
      assert.match(textContent, /On-time rate/)
    } else if (format === 'Excel') {
      const workbook = new ExcelJS.Workbook()
      await workbook.xlsx.load(file.body as Buffer)
      const sheetContent = workbook.worksheets[0]!.getSheetValues().flat().join(' ')
      assert.match(sheetContent, /Completion rate/)
      assert.match(sheetContent, /Overdue tasks/)
      assert.match(sheetContent, /On-time rate/)
    } else if (format === 'Word') {
      const documentXml = readZipEntry(file.body as Buffer, 'word/document.xml').toString('utf8')
      assert.match(documentXml, /Completion rate/)
      assert.match(documentXml, /Overdue tasks/)
      assert.match(documentXml, /On-time rate/)
    } else {
      const pdfContent = extractPdfContent(file.body as Buffer).replace(/\s+/g, '').toLowerCase()
      assert.match(pdfContent, /completionr\d+ate/)
      assert.match(pdfContent, /ov\d+erdue/)
      assert.match(pdfContent, /on-timer\d+ate/)
    }
  }

  const logoutRes = await adminAAgent.post('/api/auth/logout').send({})
  assert.equal(logoutRes.status, 200)
  const afterLogoutRefresh = await adminAAgent.post('/api/auth/refresh').send({})
  assert.equal(afterLogoutRefresh.status, 401)
})

test('Socket.IO disconnects the authenticated session on logout', async () => {
  assert.ok(realtimeServer?.address() && typeof realtimeServer.address() !== 'string')
  const address = realtimeServer.address() as import('node:net').AddressInfo
  const socketAgent = request.agent(app)
  const csrfRes = await socketAgent.get('/api/auth/csrf-token')
  const csrfToken = csrfRes.body.csrfToken as string
  const csrfCookie = (csrfRes.headers['set-cookie'] as string[]).find((cookie) =>
    cookie.startsWith('csrfToken='),
  )
  assert.ok(csrfCookie)
  const login = await socketAgent
    .post('/api/auth/login')
    .set('X-CSRF-Token', csrfToken)
    .send({ email: SUPERADMIN_EMAIL, password: SUPERADMIN_PASS })
  assert.equal(login.status, 200)
  const loginCookies = login.headers['set-cookie'] as string[]
  const accessCookie = loginCookies.find((cookie) => cookie.startsWith('accessToken='))
  const refreshCookie = loginCookies.find((cookie) => cookie.startsWith('refreshToken='))
  assert.ok(accessCookie)
  assert.ok(refreshCookie)

  const socket = new WebSocket(`ws://127.0.0.1:${address.port}/socket.io/?EIO=4&transport=websocket`, {
    headers: {
      Origin: 'http://localhost:5173',
      Cookie: accessCookie.split(';')[0]!,
    },
  })
  try {
    await waitForSocketPacket(socket, (packet) => packet.startsWith('0'), 'Engine.IO handshake')
    socket.send('40')
    await waitForSocketPacket(socket, (packet) => packet.startsWith('40'), 'authenticated namespace connection')

    const received: unknown[] = []
    socket.on('message', (data: WebSocket.RawData) => {
      const packet = data.toString()
      if (!packet.startsWith('42')) return
      const [eventName, payload] = JSON.parse(packet.slice(2)) as [string, unknown]
      if (eventName === 'test:workspace') received.push(payload)
    })
    const user = await UserModel.findOne({ email: SUPERADMIN_EMAIL })
    assert.ok(user)
    const payload = { message: 'live update' }
    emitUserEvent(user._id.toString(), 'test:workspace', payload)
    await waitForSocketPacket(socket, (packet) => packet.startsWith('42'))
    assert.deepEqual(received, [payload])

    const socketClosed = new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Socket remained connected after logout.')), 5000)
      socket.once('close', () => {
        clearTimeout(timeout)
        resolve()
      })
    })
    const logout = await request(app)
      .post('/api/auth/logout')
      .set('X-CSRF-Token', csrfToken)
      .set(
        'Cookie',
        [csrfCookie.split(';')[0]!, accessCookie.split(';')[0]!, refreshCookie.split(';')[0]!].join('; '),
      )
      .send({})
    assert.equal(logout.status, 200)
    await socketClosed
  } finally {
    socket.close()
  }

})

test('replay after logout, Bearer logout, and revoked/expired family checks invalidate access and refresh tokens', async () => {
  const agent = request.agent(app)
  const csrfRes = await agent.get('/api/auth/csrf-token')
  const csrfToken = csrfRes.body.csrfToken as string
  const csrfCookie = (csrfRes.headers['set-cookie'] as string[]).find((cookie) =>
    cookie.startsWith('csrfToken='),
  )
  assert.ok(csrfCookie)

  // 1) Replay after normal logout (access cookie, refresh cookie, and Socket.IO handshake)
  const login1 = await agent
    .post('/api/auth/login')
    .set('X-CSRF-Token', csrfToken)
    .send({ email: SUPERADMIN_EMAIL, password: SUPERADMIN_PASS })
  assert.equal(login1.status, 200)
  const cookies1 = login1.headers['set-cookie'] as string[]
  const access1 = cookies1.find((c) => c.startsWith('accessToken='))!.split(';')[0]!
  const refresh1 = cookies1.find((c) => c.startsWith('refreshToken='))!.split(';')[0]!

  const meBeforeLogout = await request(app).get('/api/auth/me').set('Cookie', access1)
  assert.equal(meBeforeLogout.status, 200)

  const logout1 = await agent.post('/api/auth/logout').set('X-CSRF-Token', csrfToken).send({})
  assert.equal(logout1.status, 200)

  assert.equal((await request(app).get('/api/auth/me').set('Cookie', access1)).status, 401)
  const replayRefresh1 = await request(app)
    .post('/api/auth/refresh')
    .set('X-CSRF-Token', csrfToken)
    .set('Cookie', [csrfCookie.split(';')[0]!, refresh1].join('; '))
    .send({})
  assert.equal(replayRefresh1.status, 401)

  // Revoked access cookie must be rejected by Socket.IO handshake
  assert.ok(realtimeServer?.address() && typeof realtimeServer.address() !== 'string')
  const address = realtimeServer.address() as import('node:net').AddressInfo
  const rejectedSocket = new WebSocket(`ws://127.0.0.1:${address.port}/socket.io/?EIO=4&transport=websocket`, {
    headers: { Origin: 'http://localhost:5173', Cookie: access1 },
  })
  try {
    await waitForSocketPacket(rejectedSocket, (packet) => packet.startsWith('0'), 'Engine.IO handshake')
    rejectedSocket.send('40')
    await waitForSocketPacket(rejectedSocket, (packet) => packet.startsWith('44'), 'auth error packet')
  } finally {
    rejectedSocket.close()
  }

  // 2) Logout with Authorization: Bearer token revokes the session family even without cookies
  const login2 = await agent
    .post('/api/auth/login')
    .set('X-CSRF-Token', csrfToken)
    .send({ email: SUPERADMIN_EMAIL, password: SUPERADMIN_PASS })
  assert.equal(login2.status, 200)
  const cookies2 = login2.headers['set-cookie'] as string[]
  const access2 = cookies2.find((c) => c.startsWith('accessToken='))!.split(';')[0]!
  const refresh2 = cookies2.find((c) => c.startsWith('refreshToken='))!.split(';')[0]!
  const bearer2 = access2.slice('accessToken='.length)

  const bearerLogout = await request(app)
    .post('/api/auth/logout')
    .set('X-CSRF-Token', csrfToken)
    .set('Cookie', csrfCookie.split(';')[0]!)
    .set('Authorization', `Bearer ${bearer2}`)
    .send({})
  assert.equal(bearerLogout.status, 200)
  assert.equal((await request(app).get('/api/auth/me').set('Authorization', `Bearer ${bearer2}`)).status, 401)
  assert.equal(
    (
      await request(app)
        .post('/api/auth/refresh')
        .set('X-CSRF-Token', csrfToken)
        .set('Cookie', [csrfCookie.split(';')[0]!, refresh2].join('; '))
        .send({})
    ).status,
    401,
  )

  // 3) Expired absoluteExpiresAt invalidates both access and refresh tokens
  const login3 = await agent
    .post('/api/auth/login')
    .set('X-CSRF-Token', csrfToken)
    .send({ email: SUPERADMIN_EMAIL, password: SUPERADMIN_PASS })
  assert.equal(login3.status, 200)
  const cookies3 = login3.headers['set-cookie'] as string[]
  const access3 = cookies3.find((c) => c.startsWith('accessToken='))!.split(';')[0]!
  const refresh3 = cookies3.find((c) => c.startsWith('refreshToken='))!.split(';')[0]!
  await RefreshSessionModel.updateOne(
    { tokenHash: sha256Hex(refresh3.slice('refreshToken='.length)) },
    { $set: { absoluteExpiresAt: new Date(Date.now() - 1000) } },
  )
  assert.equal((await request(app).get('/api/auth/me').set('Cookie', access3)).status, 401)
  assert.equal(
    (
      await request(app)
        .post('/api/auth/refresh')
        .set('X-CSRF-Token', csrfToken)
        .set('Cookie', [csrfCookie.split(';')[0]!, refresh3].join('; '))
        .send({})
    ).status,
    401,
  )

  // 4) familyRevokedAt on a family blocks unrevoked session docs immediately
  const login4 = await agent
    .post('/api/auth/login')
    .set('X-CSRF-Token', csrfToken)
    .send({ email: SUPERADMIN_EMAIL, password: SUPERADMIN_PASS })
  assert.equal(login4.status, 200)
  const cookies4 = login4.headers['set-cookie'] as string[]
  const access4 = cookies4.find((c) => c.startsWith('accessToken='))!.split(';')[0]!
  const refresh4 = cookies4.find((c) => c.startsWith('refreshToken='))!.split(';')[0]!
  await RefreshSessionModel.updateOne(
    { tokenHash: sha256Hex(refresh4.slice('refreshToken='.length)) },
    { $set: { familyRevokedAt: new Date() } },
  )
  assert.equal((await request(app).get('/api/auth/me').set('Cookie', access4)).status, 401)
  assert.equal(
    (
      await request(app)
        .post('/api/auth/refresh')
        .set('X-CSRF-Token', csrfToken)
        .set('Cookie', [csrfCookie.split(';')[0]!, refresh4].join('; '))
        .send({})
    ).status,
    401,
  )
})

test('password reset revokes all active access and refresh tokens for the user', async () => {
  const email = 'reset-user@enterprise.test'
  const oldPass = 'OldStr0ng!Pass#2026'
  const newPass = 'NewStr0ng!Pass#2026'
  const user = await UserModel.create({
    fullName: 'Reset User',
    firstName: 'Reset',
    lastName: 'User',
    email,
    passwordHash: await hashPassword(oldPass),
    verified: true,
    isSuperadmin: false,
    accountStatus: 'active',
  })

  try {
    const agent = request.agent(app)
    const csrfRes = await agent.get('/api/auth/csrf-token')
    const csrfToken = csrfRes.body.csrfToken as string
    const csrfCookie = (csrfRes.headers['set-cookie'] as string[]).find((c) => c.startsWith('csrfToken='))!

    const login = await agent
      .post('/api/auth/login')
      .set('X-CSRF-Token', csrfToken)
      .send({ email, password: oldPass })
    assert.equal(login.status, 200)
    const cookies = login.headers['set-cookie'] as string[]
    const accessCookie = cookies.find((c) => c.startsWith('accessToken='))!.split(';')[0]!
    const refreshCookie = cookies.find((c) => c.startsWith('refreshToken='))!.split(';')[0]!

    const otpCode = generateNumericOtp(6)
    await PasswordResetOtpModel.create({
      userId: user._id,
      email,
      otpHash: sha256Hex(`${email}:${otpCode}`),
      attempts: 0,
      maxAttempts: 5,
      expiresAt: new Date(Date.now() + 10 * 60 * 1000),
    })

    const verifyRes = await agent
      .post('/api/auth/verify-reset-code')
      .set('X-CSRF-Token', csrfToken)
      .send({ email, code: otpCode })
    assert.equal(verifyRes.status, 200)

    const resetRes = await agent
      .post('/api/auth/reset-password')
      .set('X-CSRF-Token', csrfToken)
      .send({ token: verifyRes.body.resetToken as string, password: newPass })
    assert.equal(resetRes.status, 200)

    assert.equal((await request(app).get('/api/auth/me').set('Cookie', accessCookie)).status, 401)
    assert.equal(
      (
        await request(app)
          .post('/api/auth/refresh')
          .set('X-CSRF-Token', csrfToken)
          .set('Cookie', [csrfCookie.split(';')[0]!, refreshCookie].join('; '))
          .send({})
      ).status,
      401,
    )
  } finally {
    await RefreshSessionModel.deleteMany({ userId: user._id })
    await PasswordResetOtpModel.deleteMany({ userId: user._id })
    await UserModel.deleteOne({ _id: user._id })
  }
})

test('Socket.IO disconnects when the access token expires', async () => {
  assert.ok(realtimeServer?.address() && typeof realtimeServer.address() !== 'string')
  const address = realtimeServer.address() as import('node:net').AddressInfo
  const prevTtl = process.env.ACCESS_TOKEN_TTL
  process.env.ACCESS_TOKEN_TTL = '1s'
  let socket: WebSocket | undefined
  try {
    const agent = request.agent(app)
    const csrfRes = await agent.get('/api/auth/csrf-token')
    const csrfToken = csrfRes.body.csrfToken as string
    const login = await agent
      .post('/api/auth/login')
      .set('X-CSRF-Token', csrfToken)
      .send({ email: SUPERADMIN_EMAIL, password: SUPERADMIN_PASS })
    assert.equal(login.status, 200)
    const accessCookie = (login.headers['set-cookie'] as string[]).find((c) => c.startsWith('accessToken='))!

    socket = new WebSocket(`ws://127.0.0.1:${address.port}/socket.io/?EIO=4&transport=websocket`, {
      headers: { Origin: 'http://localhost:5173', Cookie: accessCookie.split(';')[0]! },
    })
    await waitForSocketPacket(socket, (packet) => packet.startsWith('0'), 'Engine.IO handshake')
    socket.send('40')
    await waitForSocketPacket(socket, (packet) => packet.startsWith('40'), 'authenticated namespace connection')

    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Socket stayed open after access token expiry.')), 5000)
      socket!.once('close', () => {
        clearTimeout(timeout)
        resolve()
      })
    })
  } finally {
    socket?.close()
    if (prevTtl === undefined) {
      delete process.env.ACCESS_TOKEN_TTL
    } else {
      process.env.ACCESS_TOKEN_TTL = prevTtl
    }
  }
})

