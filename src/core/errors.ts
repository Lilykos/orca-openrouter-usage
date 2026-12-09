// Shared shapes for a provider API failure: one error base, one prose mapper and the log helpers.
// Pure, no I/O.

/** A failed provider call. `status` is 0 when no response arrived at all. */
export class ApiError<Code extends string = string> extends Error {
  code: Code
  status: number
  /** Present only when the provider said how long to wait before retrying. */
  declare retryAfterMs?: number

  constructor(name: string, code: Code, status: number, message: string, retryAfterMs?: number) {
    super(message)
    this.name = name
    this.code = code
    this.status = status
    if (retryAfterMs !== undefined) this.retryAfterMs = retryAfterMs
  }
}

/**
 * What varies between providers without changing the shared sentence shapes.
 * `forbidden` is set only by a provider that reports 403 separately from 401 and treats both as a bad key.
 */
export type ProviderErrorOptions = { forbidden?: boolean }

const unexpectedBody = (provider: string): string => `${provider} sent an unexpected response.`

/** Plain-English reason for a failure a person can act on; an unknown failure gets the provider line. */
export function describeProviderError(e: unknown, provider: string, opts: ProviderErrorOptions = {}): string {
  if (!(e instanceof ApiError)) return `Something went wrong talking to ${provider}.`
  switch (e.code) {
    case 'unauthorized':
      return `${provider} rejected this key. It may be mistyped or revoked.`
    case 'forbidden':
      return opts.forbidden === true
        ? "This key isn't allowed to read account data. Use a management key."
        : unexpectedBody(provider)
    case 'rate_limited':
      return `${provider} is rate limiting requests. Try again in a minute.`
    case 'server':
      return `${provider} had a problem on its side. Try again shortly.`
    case 'network':
      return `Can't reach ${provider}. Check your internet connection.`
    default:
      return unexpectedBody(provider)
  }
}

/** Whether a rejection means the stored key is no longer usable. */
export function isAuthError(e: unknown, opts: ProviderErrorOptions = {}): boolean {
  if (!(e instanceof ApiError)) return false
  return e.code === 'unauthorized' || (opts.forbidden === true && e.code === 'forbidden')
}

/** A caught value's error code, for a log line. */
export const errorCode = (e: unknown): string => (e instanceof ApiError ? e.code : 'error')

/** A caught value's message, for a log line. Pure, no I/O. */
export const errText = (e: unknown): string => (e instanceof Error ? e.message : 'error')
