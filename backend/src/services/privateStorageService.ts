import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import fs from 'node:fs/promises'
import path from 'node:path'
import { getEnv } from '../config/env.js'
import { AppError } from '../utils/errors.js'

type StorageArea = 'uploads' | 'exports'
let s3Client: S3Client | undefined

function getS3Client(): S3Client {
  if (s3Client) return s3Client
  const env = getEnv()
  s3Client = new S3Client({
    region: env.S3_REGION,
    ...(env.S3_ENDPOINT ? { endpoint: env.S3_ENDPOINT, forcePathStyle: true } : {}),
    ...(env.S3_ACCESS_KEY_ID && env.S3_SECRET_ACCESS_KEY
      ? { credentials: { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY } }
      : {}),
  })
  return s3Client
}

function localPath(area: StorageArea, key: string): string {
  const env = getEnv()
  const root = area === 'uploads' ? env.uploadDirAbs : env.exportDirAbs
  const safeKey = path.basename(key)
  const destination = path.resolve(root, safeKey)
  if (!destination.startsWith(`${root}${path.sep}`)) {
    throw new AppError(400, 'Invalid storage path.', 'PATH_TRAVERSAL')
  }
  return destination
}

function bucketName(): string {
  const bucket = getEnv().S3_BUCKET
  if (!bucket) throw new AppError(500, 'S3_BUCKET is required for shared storage.', 'STORAGE_CONFIG_ERROR')
  return bucket
}

function objectKey(area: StorageArea, key: string): string {
  return `${area}/${path.basename(key)}`
}

export async function storePrivateObject(
  area: StorageArea,
  key: string,
  body: Buffer,
  contentType: string,
): Promise<void> {
  const env = getEnv()
  if (env.STORAGE_DRIVER === 's3') {
    await getS3Client().send(new PutObjectCommand({
      Bucket: bucketName(), Key: objectKey(area, key), Body: body, ContentType: contentType,
      ServerSideEncryption: 'AES256',
    }))
    return
  }
  const destination = localPath(area, key)
  await fs.mkdir(path.dirname(destination), { recursive: true })
  await fs.writeFile(destination, body, { flag: 'wx' })
}

export async function readPrivateObject(area: StorageArea, key: string): Promise<Buffer> {
  const env = getEnv()
  if (env.STORAGE_DRIVER === 's3') {
    const result = await getS3Client().send(new GetObjectCommand({ Bucket: bucketName(), Key: objectKey(area, key) }))
    if (!result.Body) throw new AppError(404, 'Stored file was not found.', 'FILE_NOT_FOUND')
    return Buffer.from(await result.Body.transformToByteArray())
  }
  try {
    return await fs.readFile(localPath(area, key))
  } catch (cause) {
    if ((cause as { code?: string })?.code === 'ENOENT') {
      throw new AppError(404, 'Stored file is no longer available on this server (ephemeral disk reset).', 'FILE_NOT_FOUND')
    }
    throw cause
  }
}

export async function deletePrivateObject(area: StorageArea, key: string): Promise<void> {
  const env = getEnv()
  if (env.STORAGE_DRIVER === 's3') {
    await getS3Client().send(new DeleteObjectCommand({ Bucket: bucketName(), Key: objectKey(area, key) }))
    return
  }
  await fs.rm(localPath(area, key), { force: true })
}

