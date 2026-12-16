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
}

/**
 * Build a Parallel client for one export call. Opening the
 * `parallel-api-key` credential and every request the client makes, body
 * reads included, stop once `deadlineMs` has passed since this call.
 * Pass a `BUDGETS` entry as each request's options.
 * Requests go through the credential's `fetch`, which adds the key. They
 * carry no `signal`: Kody's fetch crosses an RPC boundary that refuses one
 * ("AbortSignal serialization is not enabled."). The wrapper honors the
 * SDK's signal and the deadline itself, and the request underneath runs on
 * until its isolate ends it.
 *
 * Await it before the budget reservation and before any `try` that
 * reports a failed request, so that a credential error, such as an
 * unbound need, throws as itself and counts nothing.
 *
 * @param {number} deadlineMs
 * @returns {Promise<Parallel>}
 */
export async function parallel(deadlineMs) {
  const deadline = AbortSignal.timeout(deadlineMs)
  const key = await untilAbort(credential('parallel-api-key'), deadline)
  return new Parallel({
    apiKey: SDK_KEY,
    maxRetries: 0,
    fetch: async (url, { signal, ...init } = {}) => {
      const stop = signal ? AbortSignal.any([signal, deadline]) : deadline
      const response = await untilAbort(key.fetch(url, init), stop)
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
