import { connectToDatabase, disconnectFromDatabase } from '../config/database.js'
import { getEnv } from '../config/env.js'
import { logger } from '../config/logger.js'
import { PlatformSettingsModel } from '../models/PlatformSettings.js'
import { UserModel } from '../models/User.js'
import { hashPassword } from '../utils/crypto.js'
import { normalizeEmail } from '../utils/validation.js'

async function main() {
  const env = getEnv()
  const email = normalizeEmail(env.SUPERADMIN_EMAIL)
  const password = env.SUPERADMIN_PASSWORD
  const fullName = env.SUPERADMIN_NAME || 'Platform Superadmin'

  if (!email || !password) {
    throw new Error('SUPERADMIN_EMAIL and SUPERADMIN_PASSWORD must be set in the environment.')
  }

  await connectToDatabase(env.MONGODB_URI)

  const passwordHash = await hashPassword(password)
  const parts = fullName.trim().split(/\s+/)
  const firstName = parts[0] || 'Platform'
  const lastName = parts.slice(1).join(' ') || 'Superadmin'

  const existing = await UserModel.findOne({ email })
  if (existing) {
    existing.fullName = fullName
    existing.firstName = firstName
    existing.lastName = lastName
    existing.passwordHash = passwordHash
    existing.verified = true
    existing.isSuperadmin = true
    existing.accountStatus = 'active'
    await existing.save()
    logger.info('Updated bootstrapped platform superadmin', { email })
  } else {
    await UserModel.create({
      fullName,
      firstName,
      lastName,
      email,
      passwordHash,
      verified: true,
      isSuperadmin: true,
      accountStatus: 'active',
    })
    logger.info('Created bootstrapped platform superadmin', { email })
  }

  await PlatformSettingsModel.findOneAndUpdate(
    { key: 'default' },
    {
      $setOnInsert: {
        key: 'default',
        organizationSignup: env.DEFAULT_ORGANIZATION_SIGNUP,
      },
    },
    { upsert: true },
  )

  await disconnectFromDatabase()
}

main().catch(async (error) => {
  logger.error('Superadmin bootstrap failed', { error })
  await disconnectFromDatabase()
  process.exit(1)
})

