import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { NextFunction, Request, Response } from 'express'
import { requireRoles } from '../src/middleware/authorize.js'
import { issueCsrfToken } from '../src/middleware/csrf.js'
import { clearAuthCookies, setAuthCookies, signAccessToken } from '../src/services/sessionService.js'
import { verifyFileContentSignature } from '../src/services/uploadService.js'
import { assertPasswordPolicy, sha256Hex } from '../src/utils/crypto.js'
import { parsePagination } from '../src/utils/pagination.js'
import { escapeCsvField, escapeSpreadsheetCell } from '../src/utils/sanitize.js'

test('password policy enforces byte limits and rejects common passwords', () => {
  assert.throws(() => assertPasswordPolicy('short'), /8 characters/)
  assert.throws(() => assertPasswordPolicy('😀'.repeat(20)), /72 UTF-8 bytes/)
  assert.throws(() => assertPasswordPolicy('password123'), /commonly used/)
  assert.doesNotThrow(() => assertPasswordPolicy('valid-password'))
  assert.doesNotThrow(() => assertPasswordPolicy('Str0ng!Enterprise#2026'))
})

test('spreadsheet formula injection is neutralized for CSV and XLSX', () => {
  assert.equal(escapeSpreadsheetCell('=CMD("calc")'), '\'=CMD("calc")')
  assert.equal(escapeSpreadsheetCell('+1+1'), '\'+1+1')
  assert.equal(escapeSpreadsheetCell('-2+3'), '\'-2+3')
  assert.equal(escapeSpreadsheetCell('@SUM(A1:A2)'), '\'@SUM(A1:A2)')
  assert.equal(escapeSpreadsheetCell('\t=1'), '\'\t=1')
  assert.equal(escapeCsvField('=1+1,test'), '"\'=1+1,test"')
  assert.equal(escapeSpreadsheetCell('Normal project name'), 'Normal project name')
})

test('file upload signature verification rejects spoofed magic bytes', () => {
  assert.throws(
    () => verifyFileContentSignature(Buffer.from('not-a-pdf'), 'application/pdf'),
    /PDF signature/,
  )
  assert.doesNotThrow(() =>
    verifyFileContentSignature(Buffer.from('%PDF-1.7\n...'), 'application/pdf'),
  )
  assert.throws(
    () => verifyFileContentSignature(Buffer.from([0x00, 0x01, 0x02, 0x03]), 'image/png'),
    /PNG signature/,
  )
  assert.doesNotThrow(() =>
    verifyFileContentSignature(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d]), 'image/png'),
  )
  assert.throws(
    () => verifyFileContentSignature(Buffer.from([0x41, 0x00, 0x42]), 'text/plain'),
    /binary bytes/,
  )
})

test('pagination parser enforces safe caps and allowlisted sort fields', () => {
  const result = parsePagination(
    { page: '2', limit: '9999', sortBy: '__proto__', sortOrder: 'asc' },
    { allowedSortFields: ['createdAt', 'name'], defaultSortBy: 'createdAt', maxLimit: 100 },
  )
  assert.equal(result.page, 2)
  assert.equal(result.limit, 100)
  assert.equal(result.skip, 100)
  assert.equal(result.sortBy, 'createdAt')
  assert.equal(result.sortOrder, 1)
})

test('role guard rejects users outside allowed roles', () => {
  let statusCode: number | undefined
  let responseBody: { message?: string } | undefined
  let continued = false

  const response = {
    status(code: number) {
      statusCode = code
      return this
    },
    json(body: { message?: string }) {
      responseBody = body
      return this
    },
  } as unknown as Response

  const request = {
    auth: {
      userId: 'u1',
      fullName: 'Superadmin',
      email: 'superadmin@example.test',
      role: 'superadmin',
      isSuperadmin: true,
    },
  } as unknown as Request

  requireRoles('employee')(request, response, (() => {
    continued = true
  }) as NextFunction)

  assert.equal(statusCode, 403)
  assert.equal(responseBody?.message, 'You do not have permission to access this resource.')
  assert.equal(continued, false)
})

test('sha256Hex produces deterministic 64-char digest for token storage', () => {
  const hash = sha256Hex('secret-token')
  assert.equal(hash.length, 64)
  assert.notEqual(hash, 'secret-token')
})

test('production auth and CSRF cookies enforce HttpOnly, SameSite=Lax, and Secure flags', () => {
  const prevNodeEnv = process.env.NODE_ENV
  const prevJwtSecret = process.env.JWT_SECRET
  const prevAccessTtl = process.env.ACCESS_TOKEN_TTL
  process.env.NODE_ENV = 'production'
  process.env.JWT_SECRET = 'prod-test-secret-with-more-than-thirty-two-chars'
  process.env.ACCESS_TOKEN_TTL = '15m'

  try {
    const setCalls: Array<{ name: string; value: string; options: Record<string, unknown> }> = []
    const clearCalls: Array<{ name: string; options: Record<string, unknown> }> = []
    const response = {
      cookie(name: string, value: string, options: Record<string, unknown>) {
        setCalls.push({ name, value, options })
        return this
      },
      clearCookie(name: string, options: Record<string, unknown>) {
        clearCalls.push({ name, options })
        return this
      },
    } as unknown as Response

    const refreshExpiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
    const accessToken = signAccessToken('507f1f77bcf86cd799439011', false, 'family-1')
    setAuthCookies(response, { accessToken, refreshToken: 'r'.repeat(64), refreshExpiresAt })
    issueCsrfToken(response)
    clearAuthCookies(response)

    const accessSet = setCalls.find((c) => c.name === 'accessToken')
    const refreshSet = setCalls.find((c) => c.name === 'refreshToken')
    const csrfSet = setCalls.find((c) => c.name === 'csrfToken')
    assert.ok(accessSet && refreshSet && csrfSet)

    assert.equal(accessSet.options.httpOnly, true)
    assert.equal(accessSet.options.sameSite, 'lax')
    assert.equal(accessSet.options.secure, true)
    assert.equal(accessSet.options.path, '/')
    assert.ok(typeof accessSet.options.maxAge === 'number' && accessSet.options.maxAge > 0)
    assert.ok((accessSet.options.maxAge as number) <= 15 * 60 * 1000 + 1000)

    assert.equal(refreshSet.options.httpOnly, true)
    assert.equal(refreshSet.options.sameSite, 'lax')
    assert.equal(refreshSet.options.secure, true)
    assert.equal(refreshSet.options.path, '/api/auth')
    assert.equal(refreshSet.options.expires, refreshExpiresAt)

    assert.equal(csrfSet.options.httpOnly, false)
    assert.equal(csrfSet.options.sameSite, 'lax')
    assert.equal(csrfSet.options.secure, true)
    assert.equal(csrfSet.options.path, '/')

    const accessClear = clearCalls.find((c) => c.name === 'accessToken')
    const refreshClear = clearCalls.find((c) => c.name === 'refreshToken')
    assert.ok(accessClear && refreshClear)
    assert.deepEqual(accessClear.options, { httpOnly: true, secure: true, sameSite: 'lax', path: '/' })
    assert.deepEqual(refreshClear.options, { httpOnly: true, secure: true, sameSite: 'lax', path: '/api/auth' })
  } finally {
    process.env.NODE_ENV = prevNodeEnv
    process.env.JWT_SECRET = prevJwtSecret
    process.env.ACCESS_TOKEN_TTL = prevAccessTtl
  }
})

