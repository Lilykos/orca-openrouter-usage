// The GET + JSON skeleton both provider clients share: bearer auth, a timeout, an optional retry
// policy and one place where a failure becomes a typed error. Pure apart from the injected fetch.
import type { ApiError } from './errors'

const TIMEOUT_MS = 15_000

export type Query = Record<string, string | number | boolean>

/**
 * How a client reacts to 429 and 5xx before giving up. Empty delay lists mean no retries at all,
 * which is what DeepSeek does today: retry behaviour is always a caller's explicit choice.
 */
export type RetryPolicy = {
  rateLimited: { delaysMs: readonly number[]; maxWaitMs?: number }
  server: { delaysMs: readonly number[] }
}

/** For a provider whose requests are never retried. */
export const NO_RETRY: RetryPolicy = { rateLimited: { delaysMs: [] }, server: { delaysMs: [] } }

export type JsonClientOptions = {
  key: string
  baseUrl: string
  fetch?: typeof fetch
  sleep?: (ms: number) => Promise<void>
  retry: RetryPolicy
  /** No response (DNS, timeout, abort). */
  networkError(path: string): ApiError
  /** A non-ok response after any retries: maps status to a code and message. */
  statusError(status: number, path: string, retryAfterMs?: number): ApiError
  /** An ok response whose body is not valid JSON. */
  unreadable(path: string, status: number): ApiError
}

export type JsonClient = {
  get<T>(path: string, query?: Query): Promise<T>
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** Retry-After in seconds; undefined when absent or not a number of seconds. */
function parseRetryAfterMs(header: string | null): number | undefined {
  if (header === null || !header.trim()) return undefined
  const seconds = Number(header.trim())
  if (!Number.isFinite(seconds) || seconds < 0) return undefined
  return Math.round(seconds * 1000)
}

export function createJsonClient(opts: JsonClientOptions): JsonClient {
  const doFetch: typeof fetch = opts.fetch ?? ((input, init) => fetch(input, init))
  const sleep = opts.sleep ?? defaultSleep

  async function get<T>(path: string, query?: Query): Promise<T> {
    const url = new URL(opts.baseUrl + path)
    if (query) {
      for (const [k, v] of Object.entries(query)) url.searchParams.set(k, String(v))
    }
    let rateRetries = 0
    let serverRetries = 0
    for (;;) {
      let res: Response
      try {
        res = await doFetch(url.toString(), {
          method: 'GET',
          headers: { Authorization: `Bearer ${opts.key}`, Accept: 'application/json' },
          signal: AbortSignal.timeout(TIMEOUT_MS),
        })
      } catch {
        // Deliberately generic: the underlying error text is not surfaced.
        throw opts.networkError(path)
      }

      if (res.ok) {
        try {
          return (await res.json()) as T
        } catch {
          throw opts.unreadable(path, res.status)
        }
      }

      const retryAfterMs = parseRetryAfterMs(res.headers.get('retry-after'))
      const rate = opts.retry.rateLimited
      if (res.status === 429 && rateRetries < rate.delaysMs.length) {
        const delay = retryAfterMs ?? rate.delaysMs[rateRetries]
        // A long Retry-After would stall the shared refresh (and the panel) for that long: fail fast instead.
        if (rate.maxWaitMs !== undefined && delay > rate.maxWaitMs) throw opts.statusError(res.status, path, retryAfterMs)
        rateRetries++
        await sleep(delay)
        continue
      }
      const server = opts.retry.server
      if (res.status >= 500 && serverRetries < server.delaysMs.length) {
        const delay = server.delaysMs[serverRetries]
        serverRetries++
        await sleep(delay)
        continue
      }
      throw opts.statusError(res.status, path, retryAfterMs)
    }
  }

  return { get }
}
