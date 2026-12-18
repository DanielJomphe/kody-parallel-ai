import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { afterEach, beforeEach, test } from 'node:test'

import extract from '../src/extract.js'
import researchStart from '../src/research-start.js'
import search from '../src/search.js'
import { INJECTED_KEY, json, stubFetch, stubStorage } from './helpers.js'

let fetchStub
let storage
let signals
const { any } = AbortSignal
beforeEach(() => {
  storage = stubStorage()
  signals = []
  AbortSignal.any = (list) => {
    const signal = any.call(AbortSignal, list)
    signals.push(signal)
    return signal
  }
})
afterEach(() => {
  AbortSignal.any = any
  fetchStub?.restore()
  storage.restore()
})

test('a call that finished leaves no abort listener on its request signal', async () => {
  fetchStub = stubFetch(json(200, { search_id: 's', session_id: 'x', results: [] }))
  await search({ queries: ['a'] })
  assert.ok(signals.length > 0, 'the request carried a signal to honor')
  for (const signal of signals) assert.equal(getEventListeners(signal, 'abort').length, 0)
})

test('a fetch that throws synchronously leaves no abort listener', async () => {
  const original = globalThis.fetch
  globalThis.fetch = () => {
    throw new TypeError('boom')
  }
  try {
    await assert.rejects(search({ queries: ['a'] }), { message: 'Connection error.' })
    assert.ok(signals.length > 0, 'the request carried a signal to honor')
    for (const signal of signals) assert.equal(getEventListeners(signal, 'abort').length, 0)
  } finally {
    globalThis.fetch = original
  }
})

test('caller text that quotes secret syntax reaches Parallel as written', async () => {
  const quote = 'What does {{secret:parallel-api-key}} mean in a Kody request?'
  fetchStub = stubFetch(
    json(200, { search_id: 's', session_id: 'x', results: [] }),
    json(200, { extract_id: 'e', results: [], errors: [] }),
    json(200, { run_id: 'trun_1', status: 'queued', is_active: true, processor: 'lite', created_at: null, modified_at: null }),
  )
  await search({ queries: [quote], objective: quote })
  const url = 'https://example.com/{{secret:parallel-api-key}}'
  await extract({ urls: [url], objective: quote })
  await researchStart({ input: quote, processor: 'lite', description: quote })
  for (const { headers } of fetchStub.requests) {
    assert.equal(headers['x-api-key'], INJECTED_KEY)
    assert.equal(headers['x-kody-secret-resolution'], undefined)
  }
  const [searched, extracted, started] = fetchStub.requests.map((request) => request.body)
  assert.deepEqual([searched.search_queries, searched.objective], [[quote], quote])
  assert.deepEqual([extracted.urls, extracted.objective], [[url], quote])
  assert.deepEqual([started.input, started.task_spec.output_schema.description], [quote, quote])
})
