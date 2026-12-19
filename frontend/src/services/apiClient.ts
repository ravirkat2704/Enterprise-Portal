// Use the frontend origin by default. Vite proxies /api to the backend in
// development, and production deployments can route /api through their proxy.
export const API_URL = import.meta.env.VITE_API_URL || '/api'

export const API_ORIGIN = API_URL.replace(/\/api\/?$/, '')

let csrfTokenPromise: Promise<string> | null = null
let refreshPromise: Promise<boolean> | null = null

export class ApiError extends Error {
  public readonly status: number
  public readonly code?: string

  constructor(message: string, status: number, code?: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
  }
}

export async function fetchApi(url: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init)
  } catch (cause) {
    if (cause instanceof TypeError) {
      throw new Error(
        'Could not connect to the server. Make sure the backend is running and try again.',
        { cause },
      )
    }
    throw cause
  }
}

export async function getCsrfToken(forceRefresh = false): Promise<string> {
  if (forceRefresh) {
    csrfTokenPromise = null
  }
  if (!csrfTokenPromise) {
    const promise = fetchApi(`${API_URL}/auth/csrf-token`, {
      method: 'GET',
      credentials: 'include',
    })
      .then(async (response) => {
        const data: unknown = await response.json().catch(() => ({}))
        if (!response.ok && response.status >= 500) {
          throw new ApiError(
            'Could not reach the backend server. Make sure the backend and database are running and try again.',
            response.status,
          )
        }
        if (
          !response.ok ||
          typeof data !== 'object' ||
          data === null ||
          !('csrfToken' in data) ||
          typeof data.csrfToken !== 'string'
        ) {
          throw new ApiError(
            'We could not verify this request. Please refresh and try again.',
            response.status,
          )
        }
        return data.csrfToken
      })
      .catch((error) => {
        if (csrfTokenPromise === promise) {
          csrfTokenPromise = null
        }
        throw error
      })
    csrfTokenPromise = promise
  }
  return csrfTokenPromise
}

export async function tryRefreshSession(): Promise<boolean> {
  if (!refreshPromise) {
    refreshPromise = (async () => {
      try {
        const sendRefresh = async (forceCsrf: boolean) => {
          const csrfToken = await getCsrfToken(forceCsrf)
          return fetchApi(`${API_URL}/auth/refresh`, {
            method: 'POST',
            credentials: 'include',
            headers: {
              'Content-Type': 'application/json',
              'X-CSRF-Token': csrfToken,
            },
            body: JSON.stringify({}),
          })
        }
        let response = await sendRefresh(false)
        if (response.status === 403) {
          response = await sendRefresh(true)
        }
        return response.ok
      } catch {
        return false
      } finally {
        refreshPromise = null
      }
    })()
  }
  return refreshPromise
}

export async function apiRequest<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
    body?: unknown
    formData?: FormData
    skipAuthRefresh?: boolean
  } = {},
): Promise<T> {
  const method = options.method ?? 'GET'
  const isMutation = method !== 'GET'

  const perform = async (forceCsrf = false) => {
    const headers: Record<string, string> = {}
    if (isMutation) {
      headers['X-CSRF-Token'] = await getCsrfToken(forceCsrf)
    }
    if (options.body !== undefined && !options.formData) {
      headers['Content-Type'] = 'application/json'
    }

    return fetchApi(`${API_URL}${path}`, {
      method,
      credentials: 'include',
      headers,
      ...(options.formData
        ? { body: options.formData }
        : options.body !== undefined
          ? { body: JSON.stringify(options.body) }
          : {}),
    })
  }

  const retryIfCsrfMismatch = async (res: Response) => {
    if (res.status !== 403 || !isMutation) return res
    const peek: unknown = await res
      .clone()
      .json()
      .catch(() => ({}))
    if (
      typeof peek === 'object' &&
      peek !== null &&
      'code' in peek &&
      peek.code === 'CSRF_MISMATCH'
    ) {
      return perform(true)
    }
    return res
  }

  let response = await retryIfCsrfMismatch(await perform(false))

  if (
    response.status === 401 &&
    !options.skipAuthRefresh &&
    (!path.startsWith('/auth/') || path === '/auth/me' || path === '/auth/profile')
  ) {
    const refreshed = await tryRefreshSession()
    if (refreshed) {
      response = await retryIfCsrfMismatch(await perform(false))
    }
  }

  const data: unknown = await response.json().catch(() => ({}))
  if (!response.ok) {
    const message =
      typeof data === 'object' && data !== null && 'message' in data && typeof data.message === 'string'
        ? data.message
        : 'The request could not be completed.'
    const code =
      typeof data === 'object' && data !== null && 'code' in data && typeof data.code === 'string'
        ? data.code
        : undefined
    throw new ApiError(message, response.status, code)
  }

  return data as T
}

export function resolveBackendDownloadUrl(relativeOrAbsoluteUrl: string): string {
  const trimmed = relativeOrAbsoluteUrl.trim()
  if (!trimmed || trimmed.startsWith('//')) {
    throw new Error('Invalid download URL.')
  }
  const allowedOrigin = API_ORIGIN || window.location.origin
  if (/^https?:\/\//i.test(trimmed)) {
    const parsed = new URL(trimmed)
    if (parsed.origin !== new URL(allowedOrigin, window.location.origin).origin && parsed.origin !== window.location.origin) {
      throw new Error('Blocked untrusted download origin.')
    }
    return parsed.toString()
  }
  return `${API_ORIGIN}${trimmed.startsWith('/') ? '' : '/'}${trimmed}`
}

