# @danj/parallel agent notes

This package calls Parallel at `api.parallel.ai` for web search, page
extraction, and deep research. Every paid call first counts against a daily
budget kept in the package's storage. Setup, costs, the processor cap, and
the budget are in `README.md`. Name and report verification runs with the
words in `docs/verification.md`.

## Rules

- Never ask the user for the Parallel API key in chat. To set or replace
  it, send this link and wait until the user says it is saved:
  `https://kody.codes/connect/credential?kind=secret&kindMode=required&name=parallel-api-key&provider=parallel-api-key&description=Parallel%20API%20key&allowedHosts=api.parallel.ai`
  The link sets the key's provider to `parallel-api-key`, so that the key
  fills the package's declared need. A new key also needs its inject set to
  the header `x-api-key`, format `{value}`, as `README.md` "Set it up" says;
  no link can set it. With the user's OK, set it with `credentialUpdate`
  through the MCP `api` tool: `{ credential_id, inject: { kind: 'header',
  name: 'x-api-key', format: '{value}' } }`, with the id from `secretList`.
  Kody refuses an inject change from `execute`.
- Deep research costs up to $0.30 per run. Use `pro` (the default) or a
  cheaper processor unless the user asks for `ultra`. When the user asks
  for `ultra2x`, `ultra4x`, or `ultra8x`, say that the package caps research
  at `ultra`. Do not call `api.parallel.ai` yourself to get around the cap.
- Never retry `research-start` after an error with
  `code: 'run_unconfirmed'`, which says "A paid run may have started
  anyway". Tell the user, and let them check their runs.
- An error with `code: 'budget'` means today's budget is spent. Tell the
  user. Do not retry until the next day in Toronto time, and do not raise
  the budget unless the user asks.
- Call `budget-set` only when the user asks for a new daily budget. Other
  packages must not import it.
- In `README.md`, link only to absolute URLs. Kody shows relative links as
  plain text.

## Imports

```js
import search from 'kody:@danj/parallel/search'
import extract from 'kody:@danj/parallel/extract'
import researchStart from 'kody:@danj/parallel/research-start'
import researchGet from 'kody:@danj/parallel/research-get'
import researchOptions from 'kody:@danj/parallel/research-options'
import budgetSet from 'kody:@danj/parallel/budget-set'
```

Each export takes one input object. An unknown key is an error, so pass
only the keys below.

## Which export to use

| Need | Export | Input |
| --- | --- | --- |
| Find pages about a topic, or check a current fact | `search` | `{ queries: string[], objective?, mode?: 'turbo'\|'fast'\|'basic'\|'advanced', maxCharsTotal? }` |
| Read pages whose URLs you have | `extract` | `{ urls: string[] (1-20), objective?, queries?: string[], fullContent?: boolean, maxCharsTotal? }` |
| Answer a question that needs many sources and a cited report | `research-start`, then `research-get` | `{ input: string, processor?, output?: 'text'\|'auto', description?, fallbackProcessor?, pool?: { key, budgetMills } }`, then `{ runId }` |
| See the allowed processors, their costs and times, and today's spending | `research-options` | `{}` |
| Set the daily budget, when the user asks | `budget-set` | `{ budgetMills: integer ≥ 0 }` |

- `search` returns `{ searchId, results: [{ url, title, publishDate, excerpts }] }`.
  Give 1 to 3 keyword queries of 3 to 6 words, plus an `objective` in plain
  words. `mode` defaults to `fast`.
- `extract` returns `{ extractId, results: [{ url, title, publishDate, excerpts, fullContent }], errors: [{ url, errorType, httpStatusCode, content }] }`.
  A URL that Parallel could not read is in `errors`. `fullContent` is
  `null` unless you pass `fullContent: true`.
- `research-start` returns `{ runId, status, processor }` at once.
  `processor` is the one charged and started. Its `output` defaults to
  `text`, a markdown report. `auto` returns JSON whose shape Parallel
  chooses. `description` tells Parallel how to write a `text` report, and
  is an input error with `auto`. `fallbackProcessor` starts instead when
  `processor` does not fit the budget. `pool` adds a second daily budget,
  `budgetMills`, shared by every run that names the same `key`.
- `research-get` returns `{ runId, status, processor, createdAt, modifiedAt, done, next }`,
  plus `output`, `error`, or `retryAfterSeconds` as the table under "Deep
  research" says. `createdAt` and `modifiedAt` are Parallel's RFC 3339
  times for the run, or `null` when Parallel sends none. `modifiedAt` is the
  run's last change, so on a finished run `modifiedAt - createdAt` is its
  time from creation to completion, queueing included.
- `research-options` returns `{ day, tiers: [{ processor, mills, shortestSeconds, longestSeconds }], spentMills, pools: { [key]: mills }, budgetMills, ceilingMills }`.
  `tiers` lists the allowed processors, cheapest first. `budgetMills` is the
  budget in effect, at most `ceilingMills`.
- `budget-set` returns `{ budgetMills }`, the budget in effect. A value
  above the ceiling sets the ceiling.

## Budget

Money is in mills, tenths of a cent: 500 mills is $0.50.

| Call | Counts |
| --- | --- |
| `search`, any `mode` | 5 |
| `extract` | 1 per URL |
| `research-start` | `lite` 5, `base` 10, `core` 25, `core2x` 50, `pro` 100, `ultra` 300 |
| `research-get`, `research-options`, `budget-set` | 0 |

- The day is the calendar day in `America/Toronto`, read in the same synchronous step that sends the reservation statement. A statement that reaches storage just after midnight counts on the earlier day, so the cap holds per day label.
- The budget is 500 mills until `budget-set` changes it. The ceiling,
  `CEILING_MILLS` in `src/ledger.js`, is 1000.
- Each paid call counts before its request, and is never given back, even
  when the request then fails.
- A call that does not fit throws
  `@danj/parallel/budget: daily budget reached` with `code: 'budget'`, and
  sends no request. With `fallbackProcessor`, `research-start` throws only
  when neither processor fits.
- A storage error throws as is, and sends no request.
- Ledger rows are never deleted.

## Deep research: start, then poll

A run takes from 5 seconds (`lite`) to 25 minutes (`ultra`). One
`research-get` call makes one status check and returns. It never waits for
the run.

With a shell, do steps 2 to 5 in one command: see "Poll in one local run"
below.

1. Call `research-start({ input })`. Keep `runId`.
2. Wait about 30 seconds. Use the `retryAfterSeconds` value when it is
   present.
3. Call `research-get({ runId })`.
4. Act on the result:
   - `done: true` and `output` present: the run completed.
     `output.content` is the report (a string for `text`, an object for
     `auto`). `output.basis` holds the reasoning and the citations
     (`citations: [{ url, title, excerpts }]`). Cite the sources.
   - `done: false` and `retryAfterSeconds` present: go back to step 2.
   - `error` present: stop polling. Tell the user `error.message`, and
     `error.refId` when it is not `null`.
5. Stop after about 30 minutes without `done: true`. Tell the user the run
   id, so that they can check it later.

`next` repeats the step to take in plain words.

| `status` | `done` | What to do |
| --- | --- | --- |
| `queued`, `running`, `cancelling` | `false` | Poll again in about 30 s |
| `completed` with output | `true` | Read `output` |
| `completed` without output | `false` | The result is not served yet. Poll again in about 30 s |
| `failed`, `cancelled` | `true` | Stop. Report `error` |
| `action_required` | `false` | Stop. Report `error`. The user must act at `https://platform.parallel.ai` |
| any other status | `false` | Stop. Report `error` |

### Poll in one local run

Local execute has no run cap, so one run can wait for the report. Save this
module as `research-poll.js` in a folder outside this checkout:

```js
import researchGet from 'kody:@danj/parallel/research-get'

export default async function main({ runId }) {
  const firstCheck = Date.now()
  while (true) {
    const run = await researchGet({ runId })
    const deadline = (Date.parse(run.createdAt) || firstCheck) + 30 * 60_000
    if (!run.retryAfterSeconds || Date.now() >= deadline) return run
    await new Promise((resolve) => setTimeout(resolve, run.retryAfterSeconds * 1000))
  }
}
```

```sh
npx -y @kodycodes/cli@latest execute --file research-poll.js --params '{"runId":"trun_..."}'
```

- It returns the last `research-get` result: act on it as steps 4 and 5 say.
  A result that still has `retryAfterSeconds` means that the 30 minutes ran
  out.
- Start the command in the background: it can outlast your shell's limit.
- Each time the command stops early or throws, act on the first of these that
  fits its error. A status check is free and starts nothing new: always run
  the command again with the same `runId`.
  1. A Kody plan limit is used up, such as `CPU time (ms) include used up: ...`
     or `Kody plan limit reached ...`: do not run the command again. Tell the
     user the message and the run id.
  2. Kody says when to retry, such as `Too many requests for this API token
     (300 per 60s). Retry after 60s.`: wait the time after "Retry after", then
     run the command again.
  3. Kody limits requests without giving a time: wait a minute, then run the
     command again.
  4. Anything else, such as a timeout or a Parallel error: wait a minute, then
     run the command again. If it fails this way again, see "Errors" below.
- Before any of these waits, check that it ends before 30 minutes have passed
  since `research-start`. If not, do step 5 now, and tell the user Kody's
  message when it gave one.
- Once about 30 minutes have passed since `research-start`, stop the command
  if it still runs, do not rerun it to keep waiting, and do step 5.

Never loop like this inside a hosted Kody run, such as the hosted `execute`
tool, a package handler, or a job: the run's time limit can cut the loop off.
Without a shell, make one `research-get` call per hosted run.

## Publishing

The package is publish-locked on Kody, so Kody refuses any push to its
`main`. A change goes live only when the user merges a Kody merge request on
the website. The API cannot merge it (`owner_must_merge`).

1. On the user's word, check out `main` with the change, then run
   `scripts/push-main.sh`. On a clean export of the HEAD commit it runs
   `npm ci`, `npm test`, Kody's `dev check`, and `scripts/mock-check.mjs`,
   which runs the budget and research exports in Kody's local runtime. It
   then pushes that commit to the branch
   `publish/<first 12 characters of the SHA>` on Kody, not to the `github`
   remote, and opens a merge request, or finds the one already open for that
   commit. On a pass, its last two stdout lines are
   `merge_request=<link>` and `status=pass`. Any failure ends with
   `status=fail` and a `reason=` line naming the step, and prints no link.
   `reason=base` means Kody's `main` has a commit that local `main` lacks,
   such as a Kody codemod merge request the user merged. Fetch it with
   `git fetch https://kody.codes/@danj/parallel.git main`, merge
   `FETCH_HEAD` into `main` (do not rebase: `main` is already on GitHub),
   push `main` to the `github` remote, and run the script again.
   `reason=no-change` means Kody's `main` already is the HEAD commit, so
   there is nothing to propose.
2. Send the user that link. Never send a link from a plain `git push`, the
   Repo tab, or the Settings page. The user reads the diff and clicks Merge.
   Kody runs its publish checks then. A failed check is listed on the page,
   and nothing merges. A credential check can ask the user to approve first.
   When a run on a newer commit opens a new request, tell the user to reject
   the older one.
3. When the user says it is merged, check that `packageGet` shows the commit
   as `serving_commit` and `status: 'ready'` for the need under
   `credentials.needs`, then run the live checks below.

Never push to Kody's `main`, and never run `kody package publish`. Propose
each of your changes only through the script. It holds this package's id and
Kody remote.

## Live checks

Run these with local execute, not the hosted `execute` tool, which Kody
meters. Save the module below as `live-check.js` in a folder outside this
checkout, so that its imports load the published package rather than the
working tree, and run it from there:

```sh
npx -y @kodycodes/cli@latest execute --file live-check.js
```

Parallel bills about $0.007 in total, and the checks count 11 mills against
the budget. The only research run is one `lite` run. Local execute has no
run cap; each call keeps its own deadline, and the run took 19 s on
2026-12-16.

```js
import search from 'kody:@danj/parallel/search'
import extract from 'kody:@danj/parallel/extract'
import researchStart from 'kody:@danj/parallel/research-start'
import researchOptions from 'kody:@danj/parallel/research-options'

export default async function main() {
  const before = await researchOptions({})
  const refusals = {}
  for (const [name, call] of [
    ['processor', { input: 'test', processor: 'ultra2x' }],
    ['budget', { input: 'test', processor: 'lite', pool: { key: 'live-check', budgetMills: 0 } }],
  ]) {
    try {
      await researchStart(call)
    } catch (error) {
      refusals[name] = error.code ?? error.message
    }
  }
  const found = await search({ queries: ['parallel web search api'] })
  const read = await extract({ urls: ['https://docs.parallel.ai/getting-started/pricing'] })
  const run = await researchStart({ input: 'What is Parallel Web Systems?', processor: 'lite' })
  const after = await researchOptions({})
  return {
    results: found.results.length,
    read: read.results.length,
    runId: run.runId,
    processor: run.processor,
    refusals,
    counted: after.spentMills - before.spentMills,
  }
}
```

Local execute refuses a top-level `return`; keep the code inside
`export default async function main()`.

Expect `results` above 0, `read` equal to 1, a `runId`, `processor` equal to
`lite`, `refusals.processor` equal to `invalid_input`, `refusals.budget`
equal to `budget`, and `counted` equal to 11, unless
another caller made a paid call at the same time. If the
first call throws a budget error, today's budget is already spent: stop and
tell the user. Then run `research-poll.js` from "Poll in one local run" above
with that `runId`. Expect `done` to be true, `output.type` to be `text`, and
`output.basis` to list citations.

## Errors

Each refusal this package makes itself has a stable `name` and `code`. Branch
on the `code`, not on the message:

| `code` | `name` | Thrown by |
| --- | --- | --- |
| `invalid_input` | `InputError` | Every export, before any request. See "Input errors" |
| `budget` | `BudgetError` | `search`, `extract`, `research-start`, before any request. See "Budget" |
| `run_unconfirmed` | `UnconfirmedRunError` | `research-start`, after its request. See "research-start" |

### Input errors

The package checks the input before any request. An invalid input throws
`@danj/parallel/<export>: <problems>`, with problems joined by `; `. Each
problem names the key, or the list index, such as `queries.1`:

| Message | Cause |
| --- | --- |
| `<key>: unknown key. Accepted keys: <keys>` | A key the export does not take |
| `processor: Expected one of: lite, base, core, core2x, pro, ultra` | A processor outside the cap, such as `ultra2x`. `fallbackProcessor` gives the same message under its own key |
| `description: Accepted only with output 'text'` | `description` with `output: 'auto'` |
| `<key>: Expected one of: <values>` | `mode` or `output` outside its values |
| `<key>: Expected string`, `Expected array`, `Expected number`, `Expected boolean` | Wrong type, or a required key is missing |
| `<key>: Expected a non-empty string` | An empty or blank string |
| `<key>: Expected at least one item` | An empty list |
| `urls: Expected at most 20 URLs` | More than 20 URLs |
| `maxCharsTotal: Expected a positive integer` | Zero, a negative number, or a fraction |
| `budgetMills: Expected an integer of at least 0` | A negative number or a fraction, in `budget-set` or `pool` |
| `Expected object` | The input is not an object |

### Budget

`@danj/parallel/budget: daily budget reached`, with `error.code === 'budget'`.
`search`, `extract`, and `research-start` throw it before any request. See
"Budget" above.

### research-start

`@danj/parallel/research-start: Parallel did not confirm the run (<cause>). A paid run may have started anyway. Check https://platform.parallel.ai before you start another.`

With `error.code === 'run_unconfirmed'`. The request timed out, the
connection failed, or Parallel answered 408 or 5xx. The package does not
retry it, and the run stays counted against the budget. Do not start another
run until the user has checked.

### research-get

`research-get` returns these in `error.message`. It does not throw them.
Parallel's own message replaces any of them when Parallel sends one.

- `The run failed.`
- `The run was cancelled.`
- `The run needs an action this package cannot take. Check the run at https://platform.parallel.ai.`
- `Parallel sent a run status this package does not know.`

### Credential errors

`search`, `extract`, `research-start`, and `research-get` first open the
`parallel-api-key` credential. When Kody cannot open it, such as
`credential_unbound` for a key with no provider or none at all, Kody's
error throws as is, before the budget counts the call and before any
request. First read `credentials.needs` in `packageGet` for the package that
runs: this one, or the one that imports it, whose list includes this need with
`from: '@danj/parallel'`. Expect `status: 'ready'`. `status: 'expired'`
means the stored key must be replaced: send the secret link above, and do
not remap the need. Otherwise, for an unbound need, `nearMisses` says why
each same-named key did not match. Then check the key's provider and inject
(see "Rules"); on a key saved without the provider, `credentialUpdate` also
sets `provider: 'parallel-api-key'`. When there is no key, send the secret
link above.

A credential error that Kody raises on the request itself, such as a host
the key may not reach, comes after the budget counted the call, and
`research-start` wraps it in the "may have started" error above.

### Parallel errors

Any other failure throws the `parallel-web` SDK error. A reply error has a
`status` and the message `<status> <response body as JSON>`, such as
`401 {"error":{"message":"..."}}`. A connection error has the message
`Connection error.` or `Request timed out.` and no `status`.

| `status` | Meaning | What to do |
| --- | --- | --- |
| 401 | The key is missing or wrong, or its inject is not the `x-api-key` header | Check the inject (see "Rules"), then send the secret link above |
| 404 | `research-get` got an unknown `runId` | Check the run id |
| 422 | Parallel refused the input | Read the message and fix the input |
| 429 | Rate limit | Wait a minute, then try again |
| 5xx | Parallel failed | Try `search`, `extract`, or `research-get` again later |

No export retries. Each export call first opens the credential, within
10 seconds. After the budget counts the call, one deadline covers its
requests and response-body reads: 25 seconds for `search`, `extract`, and
`research-start`, 35 seconds for `research-get`. A call cut off by its
deadline throws, except that `research-get` treats a 408 result as not ready
yet. The error is a `TimeoutError`, a `Request timed out.` error, or a status
error whose message says the operation was aborted, depending on when the
deadline hit. A credential that does not open within its 10 seconds throws
a `TimeoutError` before the budget counts the call; `research-start` does
not wrap it. For `research-start`, errors from its request are wrapped in the "may have
started" error above, except status errors from 4xx responses other than
408, which are thrown unchanged. To retry `search`, `extract`, or `research-get`,
call it again.
