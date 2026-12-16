const SENSITIVE_KEY_PATTERN =
  /pass(word)?|secret|token|otp|code|cookie|authorization|smtp_pass|mongodb_uri|hash|key/i

function redactString(value: string): string {
  return value
    .replace(/mongodb(\+srv)?:\/\/[^@\s]+@/gi, 'mongodb$1://[REDACTED]@')
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
}

export function redactForLog(value: unknown, depth = 0): unknown {
  if (depth > 6) return '[TRUNCATED]'
  if (value === null || value === undefined) return value
  if (typeof value === 'string') return redactString(value)
  if (typeof value === 'number' || typeof value === 'boolean') return value
  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactString(value.message),
      ...(process.env.NODE_ENV !== 'production' && value.stack
        ? { stack: redactString(value.stack) }
        : {}),
    }
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactForLog(item, depth + 1))
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = '[REDACTED]'
      } else {
        out[k] = redactForLog(v, depth + 1)
      }
    }
    return out
  }
  return String(value)
}

type LogLevel = 'info' | 'warn' | 'error' | 'debug'

function emit(level: LogLevel, message: string, context?: Record<string, unknown>): void {
  if (process.env.NODE_ENV === 'test' && level === 'debug') {
    return
  }
  const entry = {
    timestamp: new Date().toISOString(),
    level,
    message: redactString(message),
    ...(context ? (redactForLog(context) as Record<string, unknown>) : {}),
  }
  const line = JSON.stringify(entry)
  if (level === 'error') {
    console.error(line)
  } else if (level === 'warn') {
    console.warn(line)
  } else {
    console.info(line)
  }
}

export const logger = {
  info: (message: string, context?: Record<string, unknown>) => emit('info', message, context),
  warn: (message: string, context?: Record<string, unknown>) => emit('warn', message, context),
  error: (message: string, context?: Record<string, unknown>) => emit('error', message, context),
  debug: (message: string, context?: Record<string, unknown>) => emit('debug', message, context),
}

