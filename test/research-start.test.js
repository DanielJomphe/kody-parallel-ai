import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'

import { BUDGETS, DEADLINES } from '../src/client.js'
import researchOptions from '../src/research-options.js'
import researchStart from '../src/research-start.js'
import { API, INJECTED_KEY, INVALID_INPUT, json, networkFailure, stalledBody, stalledHeaders, stubFetch, stubStorage } from './helpers.js'

let fetchStub
let storage
beforeEach(() => {
  storage = stubStorage()
})
afterEach(() => {
  fetchStub?.restore()
  storage.restore()
})

const QUESTION = 'Compare the pricing of the main web search APIs for agents.'
const TEXT_SPEC = { output_schema: { type: 'text' } }

function queued(processor) {
  return json(200, {
    run_id: 'trun_1',
    status: 'queued',
    is_active: true,
    processor,
    created_at: '2026-11-04T12:00:00Z',
    modified_at: '2026-11-04T12:00:00Z',
    interaction_id: 'int_1',
  })
}

for (const processor of ['lite', 'base', 'core', 'core2x', 'pro', 'ultra']) {
  test(`research-start sends processor ${processor} verbatim with a text output spec`, async () => {
    fetchStub = stubFetch(queued(processor))
    const result = await researchStart({ input: QUESTION, processor })
    assert.deepEqual(result, { runId: 'trun_1', status: 'queued', processor })
    assert.equal(fetchStub.requests.length, 1)
    const [request] = fetchStub.requests
    assert.equal(request.method, 'POST')
    assert.equal(request.url, `${API}/v1/tasks/runs`)
    assert.equal(request.headers['x-api-key'], INJECTED_KEY)
    assert.equal(request.headers['x-stainless-timeout'], '20')
    assert.deepEqual(request.body, { input: QUESTION, processor, task_spec: TEXT_SPEC })
  })
}

test('research-start defaults to the pro processor and text output', async () => {
  fetchStub = stubFetch(queued('pro'))
  const result = await researchStart({ input: QUESTION })
  assert.deepEqual(result, { runId: 'trun_1', status: 'queued', processor: 'pro' })
  assert.deepEqual(fetchStub.requests[0].body, { input: QUESTION, processor: 'pro', task_spec: TEXT_SPEC })
})

test('research-start with auto output sends no task spec', async () => {
  fetchStub = stubFetch(queued('core'))
  const result = await researchStart({ input: QUESTION, processor: 'core', output: 'auto' })
  assert.deepEqual(result, { runId: 'trun_1', status: 'queued', processor: 'core' })
  assert.deepEqual(fetchStub.requests[0].body, { input: QUESTION, processor: 'core' })
})

test('research-start sends a description as the text output schema description', async () => {
  fetchStub = stubFetch(queued('core'))
  await researchStart({ input: QUESTION, processor: 'core', description: 'A synthesis, then ---, then the report.' })
  assert.deepEqual(fetchStub.requests[0].body, {
    input: QUESTION,
    processor: 'core',
    task_spec: { output_schema: { type: 'text', description: 'A synthesis, then ---, then the report.' } },
  })
})

const PROCESSOR_ERROR = 'processor: Expected one of: lite, base, core, core2x, pro, ultra'
const ACCEPTED = 'Accepted keys: input, processor, output, description, fallbackProcessor, pool'
const INVALID = [
  [{ input: QUESTION, processor: 'ultra2x' }, PROCESSOR_ERROR],
  [{ input: QUESTION, processor: 'ultra4x' }, PROCESSOR_ERROR],
  [{ input: QUESTION, processor: 'ultra8x' }, PROCESSOR_ERROR],
  [{ input: QUESTION, processor: 'ULTRA' }, PROCESSOR_ERROR],
  [{ input: QUESTION, processor: 'turbo' }, PROCESSOR_ERROR],
  [{ input: QUESTION, processor: '' }, PROCESSOR_ERROR],
  [{ input: QUESTION, processor: 5 }, PROCESSOR_ERROR],
  [{ input: QUESTION, processor: null }, PROCESSOR_ERROR],
  [{ input: QUESTION, processor: ['ultra'] }, PROCESSOR_ERROR],
  [{ input: QUESTION, task_spec: TEXT_SPEC }, `task_spec: unknown key. ${ACCEPTED}`],
  [{ input: QUESTION, processor_override: 'ultra8x' }, `processor_override: unknown key. ${ACCEPTED}`],
  [{ input: QUESTION, advanced_settings: {} }, `advanced_settings: unknown key. ${ACCEPTED}`],
  [{ input: { question: QUESTION, processor: 'ultra8x' } }, 'input: Expected string'],
  [{ input: '  ' }, 'input: Expected a non-empty string'],
  [{ input: QUESTION, output: 'json' }, 'output: Expected one of: text, auto'],
  [{}, 'input: Expected string'],
  [{ input: QUESTION, output: 'auto', description: 'Two fields.' }, "description: Accepted only with output 'text'"],
  [{ input: QUESTION, description: ' ' }, 'description: Expected a non-empty string'],
  [{ input: QUESTION, fallbackProcessor: 'ultra2x' }, `fallbackProcessor: ${PROCESSOR_ERROR.slice('processor: '.length)}`],
  [{ input: QUESTION, pool: 'memo-auto' }, 'pool: Expected object'],
  [{ input: QUESTION, pool: { key: 'memo-auto' } }, 'pool.budgetMills: Expected number'],
  [{ input: QUESTION, pool: { key: '', budgetMills: 10 } }, 'pool.key: Expected a non-empty string'],
  [{ input: QUESTION, pool: { key: 'memo-auto', budgetMills: -1 } }, 'pool.budgetMills: Expected an integer of at least 0'],
  [
    { input: QUESTION, pool: { key: 'memo-auto', budgetMills: 10, day: 'today' } },
    'pool.day: unknown key. Accepted keys: key, budgetMills',
  ],
]

for (const [input, message] of INVALID) {
  test(`research-start rejects ${JSON.stringify(input).replace(QUESTION, '…')} without a request or a charge`, async () => {
    fetchStub = stubFetch()
    await assert.rejects(researchStart(input), { ...INVALID_INPUT, message: `@danj/parallel/research-start: ${message}` })
    assert.equal(fetchStub.requests.length, 0)
    assert.equal(storage.db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'spend'").get().n, 0)
  })
}

const UNCONFIRMED_RUN = { name: 'UnconfirmedRunError', code: 'run_unconfirmed' }
const UNCONFIRMED =
  'A paid run may have started anyway. Check https://platform.parallel.ai before you start another.'

test('research-start does not retry a server error and warns that a run may exist', async () => {
  fetchStub = stubFetch(json(500, { error: { message: 'boom' } }))
  await assert.rejects(researchStart({ input: QUESTION }), {
    ...UNCONFIRMED_RUN,
    message: `@danj/parallel/research-start: Parallel did not confirm the run (500 {"error":{"message":"boom"}}). ${UNCONFIRMED}`,
  })
  assert.equal(fetchStub.requests.length, 1)
})

test('research-start does not retry a network failure and warns that a run may exist', async () => {
  fetchStub = stubFetch(networkFailure)
  await assert.rejects(researchStart({ input: QUESTION }), {
    ...UNCONFIRMED_RUN,
    message: `@danj/parallel/research-start: Parallel did not confirm the run (Connection error.). ${UNCONFIRMED}`,
  })
  assert.equal(fetchStub.requests.length, 1)
})

test('research-start aborts a stalled response at its deadline and warns that a run may exist', async () => {
  const saved = DEADLINES['research-start']
  DEADLINES['research-start'] = 50
  try {
    fetchStub = stubFetch(stalledBody)
    await assert.rejects(researchStart({ input: QUESTION }), (error) => {
      assert.match(error.message, /^@danj\/parallel\/research-start: Parallel did not confirm the run \(/)
      assert.ok(error.message.endsWith(UNCONFIRMED))
      assert.equal(error.cause.name, 'TimeoutError')
      return true
    })
    assert.equal(fetchStub.requests.length, 1)
  } finally {
    DEADLINES['research-start'] = saved
  }
})

test('research-start aborts a reply whose headers never arrive at its deadline and warns that a run may exist', async () => {
  const saved = DEADLINES['research-start']
  DEADLINES['research-start'] = 50
  try {
    fetchStub = stubFetch(stalledHeaders)
    const started = Date.now()
    await assert.rejects(researchStart({ input: QUESTION }), (error) => {
      assert.equal(error.message, `@danj/parallel/research-start: Parallel did not confirm the run (Request timed out.). ${UNCONFIRMED}`)
      return true
    })
    assert.ok(Date.now() - started < 1_000, 'stopped at the deadline')
  } finally {
    DEADLINES['research-start'] = saved
  }
})

test("research-start stops a reply whose headers never arrive at the SDK's request timeout, before its deadline", async () => {
  const saved = { timeout: BUDGETS.create.timeout, deadline: DEADLINES['research-start'] }
  BUDGETS.create.timeout = 50
  DEADLINES['research-start'] = 2_000
  try {
    fetchStub = stubFetch(stalledHeaders)
    const started = Date.now()
    await assert.rejects(researchStart({ input: QUESTION }), {
      ...UNCONFIRMED_RUN,
      message: `@danj/parallel/research-start: Parallel did not confirm the run (Request timed out.). ${UNCONFIRMED}`,
    })
    assert.ok(Date.now() - started < 1_000, 'stopped at the request timeout, not the deadline')
    assert.equal(fetchStub.requests.length, 1)
  } finally {
    BUDGETS.create.timeout = saved.timeout
    DEADLINES['research-start'] = saved.deadline
  }
})

test('research-start throws a refusal from Parallel unchanged, since no run started', async () => {
  fetchStub = stubFetch(json(422, { error: { message: 'input too long' } }))
  await assert.rejects(researchStart({ input: QUESTION }), {
    status: 422,
    message: '422 {"error":{"message":"input too long"}}',
  })
  assert.equal(fetchStub.requests.length, 1)
})

test('research-start throws a credential error unchanged, counts nothing, and sends no request', async () => {
  fetchStub = stubFetch()
  const unbound = Object.assign(new Error('credential_unbound: parallel-api-key'), { code: 'credential_unbound' })
  globalThis.kodyCredentialError = unbound
  try {
    await assert.rejects(researchStart({ input: QUESTION }), unbound)
  } finally {
    delete globalThis.kodyCredentialError
  }
  assert.equal(fetchStub.requests.length, 0)
  assert.equal((await researchOptions({})).spentMills, 0)
})

test('research-start stops a credential that never opens at its deadline, counts nothing, and sends no request', async () => {
  const saved = DEADLINES.key
  DEADLINES.key = 50
  globalThis.kodyCredentialStall = true
  try {
    fetchStub = stubFetch()
    await assert.rejects(researchStart({ input: QUESTION }), { name: 'TimeoutError' })
    assert.equal(fetchStub.requests.length, 0)
    assert.equal((await researchOptions({})).spentMills, 0)
  } finally {
    DEADLINES.key = saved
    delete globalThis.kodyCredentialStall
  }
})

test('research-start starts its deadline after a slow budget reservation', async () => {
  storage.restore()
  storage = stubStorage({ delayMs: 100 })
  const saved = DEADLINES['research-start']
  DEADLINES['research-start'] = 50
  try {
    fetchStub = stubFetch(queued('pro'))
    const run = await researchStart({ input: QUESTION })
    assert.equal(run.runId, 'trun_1')
    assert.equal(fetchStub.requests.length, 1)
  } finally {
    DEADLINES['research-start'] = saved
  }
})
