import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import bcrypt from 'bcryptjs'
import { AppError } from './errors.js'

const COMMON_PASSWORDS = new Set([
  'password',
  'password1',
  'password123',
  '12345678',
  '123456789',
  '1234567890',
  'qwerty123',
  'admin123',
  'letmein1',
  'welcome1',
  'iloveyou',
  'changeme',
  'enterprise',
])

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

export function generateOpaqueToken(bytes = 32): string {
  return randomBytes(bytes).toString('hex')
}

export function generateNumericOtp(digits = 6): string {
  const max = 10 ** digits
  return randomInt(0, max).toString().padStart(digits, '0')
}

export function constantTimeStringEqual(a: string, b: string): boolean {
  const aBuf = Buffer.from(a, 'utf8')
  const bBuf = Buffer.from(b, 'utf8')
  if (aBuf.length !== bBuf.length) {
    return false
  }
  return timingSafeEqual(aBuf, bBuf)
}

export function assertPasswordPolicy(password: string): void {
  if (typeof password !== 'string') {
    throw new AppError(400, 'Password must be a string.', 'INVALID_PASSWORD')
  }
  const byteLen = Buffer.byteLength(password, 'utf8')
  if (password.length < 8 || byteLen > 72) {
    throw new AppError(
      400,
      'Password must be at least 8 characters and no more than 72 UTF-8 bytes.',
      'INVALID_PASSWORD',
    )
  }
  if (COMMON_PASSWORDS.has(password.trim().toLowerCase())) {
    throw new AppError(
      400,
      'Choose a stronger password that is not commonly used.',
      'WEAK_PASSWORD',
    )
  }
}

export async function hashPassword(password: string): Promise<string> {
  assertPasswordPolicy(password)
  return bcrypt.hash(password, 10)
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  if (typeof password !== 'string' || typeof hash !== 'string') {
    return false
  }
  if (Buffer.byteLength(password, 'utf8') > 72) {
    return false
  }
  return bcrypt.compare(password, hash)
}

