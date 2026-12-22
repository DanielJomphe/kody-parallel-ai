import { credential } from 'kody:runtime'
import Parallel from 'parallel-web'

/**
 * The SDK refuses to start without an API key, but the real one never
 * reaches this code: the `parallel-api-key` credential's inject, an
 * `x-api-key` header, replaces this value at Kody's network boundary.
 */
const SDK_KEY = 'set-by-kody-credential'

/**
 * Per-request SDK timeouts. Nothing retries: the SDK sleeps for whatever
 * Retry-After the server sends, with no upper bound, and `create` starts a
 * paid run that is not idempotent. Callers retry by calling again.
 */
export const BUDGETS = {
  search: { timeout: 20_000, maxRetries: 0 },
  extract: { timeout: 20_000, maxRetries: 0 },
  create: { timeout: 20_000, maxRetries: 0 },
  retrieve: { timeout: 15_000, maxRetries: 0 },
  result: { timeout: 15_000, maxRetries: 0 },
}

/**
 * Wall-clock limit for one export call, response bodies included. The SDK's
 * own timeout stops once headers arrive, so a stalled body would otherwise
 * hold the call open past the time limit of a hosted Kody run.
 */
export const DEADLINES = {
  search: 25_000,
  extract: 25_000,
  'research-start': 25_000,
  'research-get': 35_000,
  /** Opening the `parallel-api-key` credential, before any of the above. */
  key: 10_000,
}

/**
 * Open the `parallel-api-key` credential, or throw Kody's error as is.
 * Await it before the budget reservation and before any `try` that reports
 * a failed request, so that a credential error, such as an unbound need,
 * counts nothing and is not mistaken for a failed request.
 *
 * @returns {Promise<{ fetch: typeof fetch }>}
 */
export function openKey() {
  return untilAbort(credential('parallel-api-key'), AbortSignal.timeout(DEADLINES.key))
}

/**
 * Build a Parallel client for one export call. Every request it makes,
 * body reads included, stops once `deadlineMs` has passed since this call.
 * Pass a `BUDGETS` entry as each request's options.
 * Requests go through `key.fetch`, from `openKey()`, which adds the key.
 * They carry no `signal`: Kody's fetch crosses an RPC boundary that
 * refuses one ("AbortSignal serialization is not enabled."). The wrapper
 * honors the SDK's signal and the deadline itself, and the request
 * underneath runs on until its isolate ends it.
 * Each request also asks Kody to leave its URL and body as written, because
 * they carry the caller's text. Without that, Kody reads each `{{secret:…}}`
 * the text quotes. It fills one that matches a credential where that
 * credential's placement allows, and refuses the request elsewhere. One that
 * matches none, or that the package does not declare, is refused in a URL and
 * sent as written in a body, unless it is unclosed or over 4096 bytes.
 *
 * @param {{ fetch: typeof fetch }} key
 * @param {number} deadlineMs
 * @returns {Parallel}
 */
export function parallel(key, deadlineMs) {
  const deadline = AbortSignal.timeout(deadlineMs)
  return new Parallel({
    apiKey: SDK_KEY,
    maxRetries: 0,
    fetch: async (url, { signal, ...init } = {}) => {
      const stop = signal ? AbortSignal.any([signal, deadline]) : deadline
      const headers = new Headers(init.headers)
      headers.set('x-kody-secret-resolution', 'headers-only')
      const response = await untilAbort(key.fetch(url, { ...init, headers }), stop)
      if (response.body === null) return response
      const body = response.body.pipeThrough(new TransformStream(), { signal: stop })
      return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers })
    },
  })
}

/** `promise`, or a rejection with `signal.reason` if `signal` aborts first. */
async function untilAbort(promise, signal) {
  let abort
  const aborted = new Promise((_, reject) => {
    abort = () => reject(signal.reason)
  })
  if (signal.aborted) abort()
  else signal.addEventListener('abort', abort, { once: true })
  try {
    return await Promise.race([promise, aborted])
  } finally {
    signal.removeEventListener('abort', abort)
  }
}
