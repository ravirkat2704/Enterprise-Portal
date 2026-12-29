import 'dotenv/config'
import path from 'node:path'
import { z } from 'zod'

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(5000),
  MONGODB_URI: z.string().optional(),
  JWT_SECRET: z.string().optional(),
  JWT_REFRESH_SECRET: z.string().optional(),
  ACCESS_TOKEN_TTL: z.string().default('15m'),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(7),
  SUPERADMIN_EMAIL: z.string().optional(),
  SUPERADMIN_PASSWORD: z.string().optional(),
  SUPERADMIN_NAME: z.string().default('Platform Superadmin'),
  FRONTEND_URL: z.string().default('http://localhost:5173'),
  BACKEND_PUBLIC_URL: z.string().url().optional(),
  EMAIL_APP_URL: z.string().url().default('https://enterprise-portal-frontend.onrender.com'),
  CORS_ORIGINS: z.string().default('http://127.0.0.1:5173'),
  INVITATION_TTL_HOURS: z.coerce.number().int().min(1).max(168).default(48),
  DEFAULT_ORGANIZATION_SIGNUP: z.enum(['invite-only', 'open']).default('invite-only'),
  UPLOAD_DIR: z.string().default('./storage/uploads'),
  EXPORT_DIR: z.string().default('./storage/exports'),
  MAX_UPLOAD_BYTES: z.coerce.number().int().min(1024).max(52_428_800).default(10 * 1024 * 1024),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
  SMTP_SECURE: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  SMTP_FROM: z.string().optional(),
  REDIS_URL: z.string().optional(),
  STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
  S3_BUCKET: z.string().optional(),
  S3_REGION: z.string().default('us-east-1'),
  S3_ENDPOINT: z.string().optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
})

export type AppEnv = z.infer<typeof envSchema> & {
  uploadDirAbs: string
  exportDirAbs: string
}

export function getEnv(): AppEnv {
  const parsed = envSchema.parse(process.env)
  return {
    ...parsed,
    uploadDirAbs: path.resolve(process.cwd(), parsed.UPLOAD_DIR),
    exportDirAbs: path.resolve(process.cwd(), parsed.EXPORT_DIR),
  }
}

export function validateStartupEnv(): AppEnv {
  const env = getEnv()
  if (!env.MONGODB_URI) {
    throw new Error('MONGODB_URI is required.')
  }
  if (!env.JWT_SECRET || env.JWT_SECRET.length < 32) {
    throw new Error('JWT_SECRET must be set to at least 32 characters.')
  }
  if (env.NODE_ENV === 'production' && (!env.JWT_REFRESH_SECRET || env.JWT_REFRESH_SECRET.length < 32)) {
    throw new Error('JWT_REFRESH_SECRET must be set to at least 32 characters in production.')
  }
  if (env.NODE_ENV === 'production' && process.env.DISABLE_RATE_LIMIT === 'true') {
    throw new Error('DISABLE_RATE_LIMIT cannot be enabled in production.')
  }
  if (Boolean(env.SMTP_USER) !== Boolean(env.SMTP_PASS)) {
    throw new Error('SMTP_USER and SMTP_PASS must both be configured when SMTP auth is used.')
  }
  if (env.STORAGE_DRIVER === 's3' && !env.S3_BUCKET) {
    throw new Error('S3_BUCKET is required when STORAGE_DRIVER=s3.')
  }
  return env
}

export function getAllowedOrigins(): Set<string> {
  const env = getEnv()
  const origins = new Set<string>([
    env.FRONTEND_URL,
    ...(env.NODE_ENV === 'production' ? [] : ['http://localhost:5173', 'http://127.0.0.1:5173']),
    ...env.CORS_ORIGINS.split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
  ])
  return origins
}

export function getAccessSecret(): string {
  const secret = process.env.JWT_SECRET
  if (!secret || secret.length < 32) {
    throw new Error('JWT_SECRET must be set to at least 32 characters.')
  }
  return secret
}

export function getRefreshSecret(): string {
  const refresh = process.env.JWT_REFRESH_SECRET
  if (refresh && refresh.length >= 32) {
    return refresh
  }
  return `${getAccessSecret()}:refresh`
}

