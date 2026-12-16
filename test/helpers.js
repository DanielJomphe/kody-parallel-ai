import { DatabaseSync } from 'node:sqlite'

export const API = 'https://api.parallel.ai'
export const INJECTED_KEY = 'injected:parallel-api-key'

/** What every refused input carries besides its message. */
export const INVALID_INPUT = { name: 'InputError', code: 'invalid_input' }

/**
 * Replace `globalThis.fetch` with a stub that answers from a queue and
 * records each request. An empty queue fails the request loudly. Like
 * `fetch` in a Kody package app, it refuses any request that carries a
 * `signal`: there, `fetch` crosses an RPC boundary that cannot serialize one.
 *
 * @param {...(Response | ((init: RequestInit) => Response))} replies
 */
export function stubFetch(...replies) {
  const original = globalThis.fetch
  const requests = []
  globalThis.fetch = async (url, init = {}) => {
    if (init.signal !== undefined) throw new TypeError('AbortSignal serialization is not enabled.')
    const headers = {}
    new Headers(init.headers).forEach((value, key) => {
      headers[key] = value
    })
    requests.push({
      method: init.method,
      url: String(url),
      headers,
      body: init.body == null ? undefined : JSON.parse(init.body),
    })
    const reply = replies.shift()
    if (!reply) throw new Error(`unexpected request ${init.method} ${url}`)
    return typeof reply === 'function' ? reply(init) : reply
  }
  return { requests, restore: () => (globalThis.fetch = original) }
}

export function json(status, body, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })
}

/** A 200 reply whose headers arrive at once and whose body never does. */
export function stalledBody() {
  return new Response(new ReadableStream({}), { status: 200, headers: { 'content-type': 'application/json' } })
}

/** A reply whose headers never arrive. */
export function stalledHeaders() {
  return new Promise(() => {})
}

export function networkFailure() {
  throw new TypeError('fetch failed')
}

export function stubStorage({ fail, delayMs } = {}) {
  const db = new DatabaseSync(':memory:')
  globalThis.kodyStorage = {
    async sql(query, params = []) {
      if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs))
      if (fail) throw fail
      return { rows: db.prepare(query).all(...params) }
    },
  }
  return {
    db,
    restore: () => {
      delete globalThis.kodyStorage
      db.close()
    },
  }
}
