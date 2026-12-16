import { randomUUID } from 'node:crypto'
import path from 'node:path'
import multer from 'multer'
import { getEnv } from '../config/env.js'
import { AppError } from '../utils/errors.js'
import { deletePrivateObject, readPrivateObject, storePrivateObject } from './privateStorageService.js'

const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'text/plain',
  'text/csv',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
])

const EXTENSION_BY_MIME: Record<string, string> = {
  'application/pdf': '.pdf',
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'text/plain': '.txt',
  'text/csv': '.csv',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
}

export function createUploadMiddleware() {
  const env = getEnv()
  return multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: env.MAX_UPLOAD_BYTES,
      files: 1,
    },
    fileFilter(_request, file, callback) {
      if (!ALLOWED_MIME_TYPES.has(file.mimetype)) {
        callback(new AppError(400, 'File type is not allowed.', 'UNSUPPORTED_FILE_TYPE'))
        return
      }
      callback(null, true)
    },
  })
}

export function verifyFileContentSignature(buffer: Buffer, mimeType: string): void {
  if (!buffer || buffer.length === 0) {
    throw new AppError(400, 'Uploaded file cannot be empty.', 'EMPTY_FILE')
  }

  if (mimeType === 'application/pdf') {
    if (!buffer.subarray(0, 5).equals(Buffer.from('%PDF-'))) {
      throw new AppError(400, 'File content does not match PDF signature.', 'INVALID_FILE_SIGNATURE')
    }
    return
  }

  if (mimeType === 'image/png') {
    if (
      buffer.length < 4 ||
      buffer[0] !== 0x89 ||
      buffer[1] !== 0x50 ||
      buffer[2] !== 0x4e ||
      buffer[3] !== 0x47
    ) {
      throw new AppError(400, 'File content does not match PNG signature.', 'INVALID_FILE_SIGNATURE')
    }
    return
  }

  if (mimeType === 'image/jpeg') {
    if (buffer.length < 3 || buffer[0] !== 0xff || buffer[1] !== 0xd8 || buffer[2] !== 0xff) {
      throw new AppError(400, 'File content does not match JPEG signature.', 'INVALID_FILE_SIGNATURE')
    }
    return
  }

  if (mimeType === 'image/webp') {
    if (
      buffer.length < 12 ||
      buffer.subarray(0, 4).toString('ascii') !== 'RIFF' ||
      buffer.subarray(8, 12).toString('ascii') !== 'WEBP'
    ) {
      throw new AppError(400, 'File content does not match WEBP signature.', 'INVALID_FILE_SIGNATURE')
    }
    return
  }

  if (
    mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    mimeType === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ) {
    if (
      buffer.length < 4 ||
      buffer[0] !== 0x50 ||
      buffer[1] !== 0x4b ||
      buffer[2] !== 0x03 ||
      buffer[3] !== 0x04
    ) {
      throw new AppError(400, 'File content does not match Office document signature.', 'INVALID_FILE_SIGNATURE')
    }
    return
  }

  if (mimeType === 'text/plain' || mimeType === 'text/csv') {
    if (buffer.includes(0x00)) {
      throw new AppError(400, 'Text file contains invalid binary bytes.', 'INVALID_FILE_SIGNATURE')
    }
  }
}

export function sanitizeDisplayFilename(originalName: string): string {
  const base = path.basename(originalName || 'file').replace(/[^a-zA-Z0-9._-]/g, '_')
  return base.slice(0, 180) || 'file'
}

export async function savePrivateUpload(file: Express.Multer.File): Promise<{
  storageKey: string
  originalName: string
  mimeType: string
  sizeBytes: number
}> {
  if (!ALLOWED_MIME_TYPES.has(file.mimetype)) {
    throw new AppError(400, 'File type is not allowed.', 'UNSUPPORTED_FILE_TYPE')
  }
  verifyFileContentSignature(file.buffer, file.mimetype)

  const ext = EXTENSION_BY_MIME[file.mimetype] || ''
  const storageKey = `${randomUUID()}${ext}`
  await storePrivateObject('uploads', storageKey, file.buffer, file.mimetype)

  return {
    storageKey,
    originalName: sanitizeDisplayFilename(file.originalname),
    mimeType: file.mimetype,
    sizeBytes: file.size,
  }
}

export function readPrivateUpload(storageKey: string): Promise<Buffer> {
  return readPrivateObject('uploads', storageKey)
}

export function deletePrivateUpload(storageKey: string): Promise<void> {
  return deletePrivateObject('uploads', storageKey)
}

