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
        contentDisposition: 'inline',
        cid: BRAND_LOGO_CID,
      },
    ],
  }
  const delays = [0, 400, 1200]
  let lastError: unknown
  const brandedMessage = {
    ...message,
    text: wrapEnterpriseEmailText(message.text),
    html: wrapEnterpriseEmailHtml(message.html, message.subject),
    attachments: [
      {
        filename: 'enterprise-logo.png',
        content: ENTERPRISE_LOGO_PNG,
        cid: 'enterprise-logo',
        contentDisposition: 'inline' as const,
      },
    ],
  }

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
  const appUrl = getEnv().EMAIL_APP_URL.replace(/\/+$/, '')
  const safeAppUrl = escapeHtml(appUrl)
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
            <td align="center" style="background:#09152b;padding:24px">
              <img src="cid:${BRAND_LOGO_CID}" width="64" height="64" alt="Enterprise Project logo" style="display:block;width:64px;height:64px;margin:0 auto 10px;border:0;outline:none;text-decoration:none">
              <p style="margin:0;color:#ffffff;font-size:16px;font-weight:700;line-height:1.35">Enterprise Project</p>
              <p style="margin:4px 0 0;color:#bae6fd;font-size:10px;font-weight:700;letter-spacing:1.1px;line-height:1.4">TEAM MANAGEMENT PLATFORM</p>
            </td>
          </tr>
          <tr><td style="padding:28px 26px 24px;font-size:14px;line-height:1.65;color:#334155">${contentWithStyledLinks}</td></tr>
          <tr>
            <td style="border-top:1px solid #e2e8f0;padding:16px 26px;background:#f8fafc;color:#64748b;font-size:11px;line-height:1.5">
              <p style="margin:0">This is an automated message from ${BRAND_NAME}.</p>
              <p style="margin:8px 0 0"><a href="${safeAppUrl}" style="color:#1d4ed8;font-weight:700;text-decoration:underline">Open Enterprise Project</a></p>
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

const ENTERPRISE_LOGO_PNG = Buffer.from(
  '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',
  'base64',
)

function wrapEnterpriseEmailText(bodyText: string): string {
  return [
    'ENTERPRISE | Project & Team Management Platform',
    'Plan · Assign · Collaborate · Deliver',
    '------------------------------------------------------------',
    '',
    bodyText.trim(),
    '',
    '------------------------------------------------------------',
    'Enterprise Project & Team Management Platform',
    'support@enterprise-ptm.com | www.enterprise-ptm.com',
  ].join('\n')
}

function wrapEnterpriseEmailHtml(bodyHtml: string, subject: string): string {
  const safeSubject = escapeHtml(subject)
  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${safeSubject}</title>
  </head>
  <body style="margin:0;padding:0;background-color:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#f1f5f9;padding:24px 12px;">
      <tr>
        <td align="center">
          <table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0" style="max-width:600px;width:100%;background-color:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #cbd5e1;box-shadow:0 10px 25px rgba(15,23,42,0.08);">
            <!-- Dark Navy Brand Header (Logo Usage Example) -->
            <tr>
              <td style="background:linear-gradient(135deg,#09152b 0%,#0f2347 100%);background-color:#09152b;padding:20px 26px;">
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                  <tr>
                    <td valign="middle">
                      <table role="presentation" cellspacing="0" cellpadding="0" border="0">
                        <tr>
                          <td valign="middle" style="padding-right:14px;">
                            <img src="cid:enterprise-logo" alt="Enterprise" width="44" height="44" style="display:block;border:0;outline:none;" />
                          </td>
                          <td valign="middle" style="border-left:1px solid rgba(255,255,255,0.24);padding-left:14px;">
                            <div style="font-size:21px;font-weight:800;line-height:1.15;color:#ffffff;letter-spacing:-0.02em;">Enterprise</div>
                            <div style="font-size:11px;font-weight:500;line-height:1.35;color:#cbd5e1;margin-top:2px;">Project &amp; Team Management Platform</div>
                          </td>
                        </tr>
                      </table>
                    </td>
                    <td align="right" valign="middle" style="padding-left:12px;">
                      <span style="display:inline-block;padding:5px 10px;border-radius:999px;background-color:rgba(59,130,246,0.18);border:1px solid rgba(96,165,250,0.35);font-size:10px;font-weight:700;letter-spacing:0.06em;color:#e0f2fe;text-transform:uppercase;white-space:nowrap;">
                        Plan &middot; Assign &middot; Deliver
                      </span>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>

            <!-- Main Email Content -->
            <tr>
              <td style="padding:28px 26px;font-size:14px;line-height:1.65;color:#1e293b;">
                ${bodyHtml}
              </td>
            </tr>

            <!-- Brand Footer -->
            <tr>
              <td style="background-color:#09152b;padding:18px 26px;border-top:2px solid #2563eb;">
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                  <tr>
                    <td valign="middle">
                      <table role="presentation" cellspacing="0" cellpadding="0" border="0">
                        <tr>
                          <td valign="middle" style="padding-right:10px;">
                            <img src="cid:enterprise-logo" alt="Enterprise" width="28" height="28" style="display:block;border:0;outline:none;" />
                          </td>
                          <td valign="middle">
                            <div style="font-size:12px;font-weight:700;color:#ffffff;">Enterprise Project &amp; Team Management Platform</div>
                            <div style="font-size:11px;color:#94a3b8;margin-top:2px;">Plan &nbsp;|&nbsp; Assign &nbsp;|&nbsp; Collaborate &nbsp;|&nbsp; Deliver</div>
                          </td>
                        </tr>
                      </table>
                    </td>
                  </tr>
                  <tr>
                    <td style="padding-top:12px;border-top:1px solid rgba(255,255,255,0.12);font-size:11px;color:#cbd5e1;">
                      <span style="display:inline-block;margin-right:16px;">support@enterprise-ptm.com</span>
                      <span style="display:inline-block;color:#60a5fa;">www.enterprise-ptm.com</span>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`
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
