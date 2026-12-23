import nodemailer, { type Transporter } from 'nodemailer'
import { getEnv } from './env.js'
import { logger } from './logger.js'
import { AppError } from '../utils/errors.js'
import { getEnterpriseLogoPng } from '../utils/brandLogoPng.js'

const BRAND_LOGO_CID = 'enterprise-platform-logo@enterprise-project'
const BRAND_NAME = 'Enterprise Project & Team Management Platform'

export interface MailPayload {
  to: string
  bcc?: string[]
  subject: string
  text: string
  html: string
}

export function isSmtpConfigured(): boolean {
  return Boolean(process.env.SMTP_HOST || process.env.SMTP_USER || process.env.SMTP_PASS)
}

export function createMailer(): Transporter | null {
  if (!isSmtpConfigured()) {
    return null
  }

  const host = process.env.SMTP_HOST
  const from = process.env.SMTP_FROM
  if (!host || !from) {
    throw new AppError(500, 'SMTP_HOST and SMTP_FROM are required when SMTP is configured.', 'SMTP_CONFIG_ERROR')
  }

  if (Boolean(process.env.SMTP_USER) !== Boolean(process.env.SMTP_PASS)) {
    throw new AppError(500, 'SMTP_USER and SMTP_PASS must both be configured.', 'SMTP_CONFIG_ERROR')
  }

  const port = Number(process.env.SMTP_PORT || 587)
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new AppError(500, 'SMTP_PORT must be a valid port number.', 'SMTP_CONFIG_ERROR')
  }

  const secure = process.env.SMTP_SECURE === 'true'
  return nodemailer.createTransport({
    host,
    port,
    secure,
    requireTLS: !secure,
    ...(process.env.SMTP_USER
      ? {
          auth: {
            user: process.env.SMTP_USER,
            pass: process.env.SMTP_PASS,
          },
        }
      : {}),
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  })
}

type SmtpError = Error & {
  code?: string
  command?: string
  responseCode?: number
}

function canRetrySmtpError(error: unknown): boolean {
  const smtpError = error as SmtpError
  if (typeof smtpError.responseCode === 'number') {
    return smtpError.responseCode >= 400 && smtpError.responseCode < 500
  }

  const transientNetworkCodes = new Set([
    'ECONNECTION',
    'ETIMEDOUT',
    'ESOCKET',
    'ECONNRESET',
    'EAI_AGAIN',
    'ENETUNREACH',
    'EHOSTUNREACH',
  ])
  return (
    transientNetworkCodes.has(smtpError.code ?? '') &&
    !/^DATA$/i.test(smtpError.command ?? '')
  )
}

function smtpFailureHint(error: unknown): string {
  const smtpError = error as SmtpError
  const responseCode = smtpError.responseCode ?? 0
  if (responseCode === 535 || responseCode === 534) {
    return 'Check SMTP_USER and SMTP_PASS. Gmail and some providers require an app password.'
  }
  if (responseCode === 550 || responseCode === 553 || responseCode === 554) {
    return 'The mail provider rejected the sender or recipient. Check SMTP_FROM and verify the sender domain with your provider.'
  }
  if (responseCode >= 400 && responseCode < 500) {
    return 'The mail provider is temporarily unavailable or rate-limited. Try again shortly.'
  }
  if (['ECONNECTION', 'ETIMEDOUT', 'ESOCKET', 'ECONNRESET', 'EAI_AGAIN'].includes(smtpError.code ?? '')) {
    return 'The backend could not maintain a connection to the mail provider. Check SMTP_HOST, SMTP_PORT, TLS settings, and outbound network access.'
  }
  return 'Check the backend SMTP settings and the provider response in the backend logs.'
}

export async function sendSmtpMessage(
  mailer: Transporter,
  message: {
    from?: string
    to: string
    bcc?: string[]
    subject: string
    text: string
    html: string
    attachments?: Array<{ filename: string; content: Buffer; contentType?: string; cid?: string }>
  },
): Promise<void> {
  const brandedMessage = {
    ...message,
    text: `${BRAND_NAME}\n\n${message.text.trim()}\n\nSent by ${BRAND_NAME}.`,
    html: buildBrandedEmailHtml(message.html),
    attachments: [
      ...(message.attachments ?? []),
      {
        filename: 'enterprise-platform-logo.png',
        content: getEnterpriseLogoPng(),
        contentType: 'image/png',
        cid: BRAND_LOGO_CID,
      },
    ],
  }
  const delays = [0, 400, 1200]
  let lastError: unknown

  for (let attempt = 0; attempt < delays.length; attempt += 1) {
    if (delays[attempt]) {
      await new Promise((resolve) => setTimeout(resolve, delays[attempt]))
    }
    try {
      await mailer.sendMail(brandedMessage)
      return
    } catch (error) {
      lastError = error
      if (attempt === delays.length - 1 || !canRetrySmtpError(error)) break
    }
  }

  const smtpError = lastError as SmtpError
  logger.error('SMTP delivery failed', {
    mailErrorType: smtpError?.code,
    serverReplyNumber: smtpError?.responseCode,
    smtpCommand: smtpError?.command,
    hint: smtpFailureHint(lastError),
  })
  const temporary = canRetrySmtpError(lastError)
  throw new AppError(
    temporary ? 503 : 502,
    `Email could not be sent. ${smtpFailureHint(lastError)}`,
    temporary ? 'SMTP_TEMPORARY_FAILURE' : 'SMTP_DELIVERY_FAILED',
  )
}

function buildBrandedEmailHtml(content: string): string {
  const year = new Date().getFullYear()
  const contentWithStyledLinks = content.replace(
    /<a\b([^>]*)>/gi,
    (_tag, attributes: string) => {
      const buttonStyle = 'display:inline-block;background:#2563eb;color:#ffffff;text-decoration:none;font-weight:700;padding:10px 16px;border-radius:8px'
      const existingStyle = attributes.match(/\sstyle=(['"])(.*?)\1/i)
      const nextAttributes = existingStyle
        ? attributes.replace(existingStyle[0], ` style="${existingStyle[2]};${buttonStyle}"`)
        : `${attributes} style="${buttonStyle}"`
      return `<a${nextAttributes}>`
    },
  )
  return `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
  <body style="margin:0;background:#f1f5f9;color:#0f172a;font-family:Arial,Helvetica,sans-serif">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f1f5f9;padding:28px 12px">
      <tr><td align="center">
        <table role="presentation" width="600" cellspacing="0" cellpadding="0" style="width:100%;max-width:600px;background:#ffffff;border:1px solid #dbe4f0;border-radius:16px;overflow:hidden">
          <tr>
            <td style="background:#09152b;padding:20px 24px">
              <table role="presentation" cellspacing="0" cellpadding="0"><tr>
                <td style="padding-right:14px;vertical-align:middle">
                  <img src="cid:${BRAND_LOGO_CID}" width="48" height="48" alt="Enterprise Project logo" style="display:block;width:48px;height:48px;border:0">
                </td>
                <td style="vertical-align:middle">
                  <p style="margin:0;color:#ffffff;font-size:16px;font-weight:700;line-height:1.35">Enterprise Project</p>
                  <p style="margin:4px 0 0;color:#bae6fd;font-size:10px;font-weight:700;letter-spacing:1.1px;line-height:1.4">TEAM MANAGEMENT PLATFORM</p>
                </td>
              </tr></table>
            </td>
          </tr>
          <tr><td style="padding:28px 26px 24px;font-size:14px;line-height:1.65;color:#334155">${contentWithStyledLinks}</td></tr>
          <tr>
            <td style="border-top:1px solid #e2e8f0;padding:16px 26px;background:#f8fafc;color:#64748b;font-size:11px;line-height:1.5">
              <p style="margin:0">This is an automated message from ${BRAND_NAME}.</p>
              <p style="margin:4px 0 0">© ${year} Enterprise Project</p>
            </td>
          </tr>
        </table>
      </td></tr>
    </table>
  </body>
</html>`
}

export async function verifySmtpConnection(): Promise<{
  configured: boolean
  reachable: boolean
  hint?: string
}> {
  const mailer = createMailer()
  if (!mailer) return { configured: false, reachable: false }
  try {
    await mailer.verify()
    return { configured: true, reachable: true }
  } catch (error) {
    const smtpError = error as SmtpError
    logger.error('SMTP connection verification failed', {
      mailErrorType: smtpError?.code,
      serverReplyNumber: smtpError?.responseCode,
      smtpCommand: smtpError?.command,
      hint: smtpFailureHint(error),
    })
    return { configured: true, reachable: false, hint: smtpFailureHint(error) }
  } finally {
    mailer.close()
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export async function sendMailOrFail(payload: MailPayload): Promise<void> {
  const mailer = createMailer()
  if (!mailer) {
    throw new AppError(503, 'SMTP must be configured to send emails.', 'SMTP_UNAVAILABLE')
  }

  const from = process.env.SMTP_FROM
  await sendSmtpMessage(mailer, {
    from,
    to: payload.to,
    ...(payload.bcc?.length ? { bcc: payload.bcc } : {}),
    subject: payload.subject,
    text: payload.text,
    html: payload.html,
  })
}

export async function sendInvitationEmail(params: {
  to: string
  recipientName: string
  organizationName: string
  role: string
  setupUrl: string
  temporaryPassword: string
  expiresHours: number
}): Promise<{ deliveredVia: 'smtp' | 'dev_console' }> {
  const mailer = createMailer()
  const safeOrg = escapeHtml(params.organizationName)
  const safeName = escapeHtml(params.recipientName || 'there')
  const safeRole = escapeHtml(params.role)
  const safeUrl = escapeHtml(params.setupUrl)

  if (!mailer) {
    if (getEnv().NODE_ENV === 'production') {
      throw new AppError(503, 'SMTP must be configured to send invitation emails.', 'SMTP_UNAVAILABLE')
    }
    logger.warn('SMTP is not configured; invitation is available only in the development console', {
      to: params.to,
      organizationName: params.organizationName,
      role: params.role,
    })
    return { deliveredVia: 'dev_console' }
  }

  await sendSmtpMessage(mailer, {
    from: process.env.SMTP_FROM,
    to: params.to,
    subject: `You are invited to join ${params.organizationName} on Enterprise Project`,
    text: `Hello ${params.recipientName || 'there'},\n\nYou have been invited to join ${params.organizationName} as ${params.role}.\nSign-in email: ${params.to}\nTemporary password: ${params.temporaryPassword}\n\nOpen this single-use link within ${params.expiresHours} hours to verify the temporary password and choose a new password:\n${params.setupUrl}`,
    html: `<p>Hello ${safeName},</p><p>You have been invited to join <strong>${safeOrg}</strong> as <strong>${safeRole}</strong>.</p><p>Sign-in email: <strong>${escapeHtml(params.to)}</strong><br>Temporary password: <strong>${escapeHtml(params.temporaryPassword)}</strong></p><p><a href="${safeUrl}">Accept invitation and change your password</a></p><p>This single-use link expires in ${params.expiresHours} hours. Choose a new password during setup.</p>`,
  })

  return { deliveredVia: 'smtp' }
}

export async function sendPasswordResetOtpEmail(params: {
  to: string
  code: string
}): Promise<{ deliveredVia: 'smtp' | 'dev_console' }> {
  const mailer = createMailer()
  if (!mailer) {
    if (getEnv().NODE_ENV === 'production') {
      throw new AppError(503, 'Password reset email is not configured.', 'SMTP_UNAVAILABLE')
    }
    if (process.env.NODE_ENV === 'development') {
      console.info(`[DEV] Password reset code for ${params.to}: ${params.code}`)
    }
    logger.info('Password reset OTP generated in non-production without SMTP', {
      to: params.to,
    })
    return { deliveredVia: 'dev_console' }
  }

  await sendSmtpMessage(mailer, {
    from: process.env.SMTP_FROM,
    to: params.to,
    subject: 'Your Enterprise Project password reset code',
    text: `Your password reset code is ${params.code}. Enter it on the password recovery page within 10 minutes. If you did not request this, you can ignore this email.`,
    html: `<p>Your password reset code is:</p><p style="font-size:28px;font-weight:bold;letter-spacing:8px">${escapeHtml(params.code)}</p><p>Enter this code on the password recovery page within 10 minutes. If you did not request this, you can ignore this email.</p>`,
  })

  return { deliveredVia: 'smtp' }
}

export async function sendPasswordChangedEmail(to: string): Promise<{ delivered: boolean }> {
  const mailer = createMailer()
  if (!mailer) {
    return { delivered: false }
  }
  await sendSmtpMessage(mailer, {
    from: process.env.SMTP_FROM,
    to,
    subject: 'Your Enterprise Project password was changed',
    text: 'Your Enterprise Project password was successfully changed. If you did not make this change, contact your platform administrator immediately.',
    html: '<p>Your Enterprise Project password was successfully changed.</p><p>If you did not make this change, contact your platform administrator immediately.</p>',
  })
  return { delivered: true }
}
