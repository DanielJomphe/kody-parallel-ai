# @danj/parallel agent notes

This package calls Parallel at `api.parallel.ai` for web search, page
extraction, and deep research. Every paid call first counts against a daily
budget kept in the package's storage. Setup, costs, the processor cap, and
the budget are in `README.md`. Name and report verification runs with the
words in `docs/verification.md`.

## Rules

- Never ask the user for the Parallel API key in chat. For replacements,
  first confirm the selected key under "Credential errors". If its name
  differs from `parallel-api-key`, have the user replace its value on
  that key's Credentials page. For new setup or a confirmed
  `parallel-api-key`, send this link.
  In either case wait until the user says the key is saved.
  `https://kody.codes/connect/credential?kind=secret&kindMode=required&name=parallel-api-key&provider=parallel-api-key&description=Parallel%20API%20key&allowedHosts=api.parallel.ai`
  The link sets the key's provider to `parallel-api-key`, so that the key
  fills the package's declared need. A new key also needs its inject set to
  the header `x-api-key`, format `{value}`, as `README.md` "Set it up" says;
  no link can set it. With the user's OK, set it with `credentialUpdate`
  through the MCP `api` tool: `{ credential_id, inject: { kind: 'header',
  name: 'x-api-key', format: '{value}' } }`, using only the `secretList`
  id that matches the intended key.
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
    const run = await researchGet({ runId }).catch((error) => {
      // The SDK wraps gateway failures. Keep Kody's retry fields in CLI JSON.
      const cause = error?.cause
      if (cause?.name === 'KodyGatewayError' && typeof cause.code === 'string') throw cause
      throw error
    })
    const deadline = (Date.parse(run.createdAt) || firstCheck) + 30 * 60_000
    if (!run.retryAfterSeconds || Date.now() >= deadline) return run
    await new Promise((resolve) => setTimeout(resolve, run.retryAfterSeconds * 1000))
  }
}
```

Run this command in the background. Capture stdout and stderr separately
in private temporary files outside the checkout so a long report isn't
truncated. Parse the whole stdout file as JSON even on a nonzero exit.

```sh
npx -y @kodycodes/cli@latest execute --json --file research-poll.js --params '{"runId":"trun_..."}'
```

Read `structuredContent.result` as the last run. Follow steps 4 and 5 even
if the command succeeded. A run with `error` needs no retry. A returned
`retryAfterSeconds` means the polling time ran out.

Parallel charges nothing for status checks. Once usage billing starts for
the organization, Kody counts $0.02 in credits per 1,000 `execute` run
records, even on reused workers. Polls in one local execution share a
record. A retry that creates a new record counts again.

Only retry the status command with the original `runId`. Never
repeat `research-start`. Keep the same deadline across attempts, 30 minutes
after the start. If a wait would reach or pass it, stop now. At the deadline
stop any running command and follow step 5.

For a command failure, keep the time and request ID as described under
"Kody incidents" below. Read `structuredContent.error` (object or string),
or the top-level object when `error: true`. Use its `message` or the string
itself. With missing or broken JSON, stop if stderr shows exhaustion.
Otherwise treat missing or broken JSON as an ordinary failure. Take the first matching row.

| Signal | Action |
| --- | --- |
| Kody reports `entitlement_limit` or a spent plan limit such as “include used up” or “Kody plan limit reached” | Stop even if a retry delay is present. |
| Kody throttle (`rate_limited`, `org_cpu_budget_exceeded`, numeric status 429, valid `retry_after_seconds` or clear Kody throttling text) | Wait as below, then rerun the status command. |
| Anything else, including a timeout, a bare connection error or a Parallel SDK string starting with 429 | Wait one minute and retry once in total for this run ID. On a second ordinary failure stop, even after intervening throttles. “Errors” below explains causes but grants no further retries here. |

For a throttle, use `retry_after_seconds` (nonnegative safe integer).
The CLI already prefers the HTTP Retry-After header. For zero wait one
minute to avoid a tight loop. If missing or invalid, use an explicit
positive delay in Kody's message such as “Retry after 90s” or “Retry
after 90 seconds”. Otherwise wait one minute. A connection error without
a gateway cause can hide the reason.

When stopping on a command failure, give the run ID and a brief reason.
Include the advised retry delay if known. Separately report any recognized
`scope` label (such as `api_token` or `ip`), `limit` and `window_seconds`
(positive safe integers for the two counts). Omit unknown or invalid
fields. The window measures usage. It does not set the wait. Keep raw
errors and logs private. A throttle alone says nothing about sign-in.

Never loop like this inside a hosted Kody run, such as the hosted `execute`
tool, a package handler, or a job: the run's time limit can cut the loop off.
Without a shell, make one `research-get` call per hosted run. Each such
run has its own record.

### Kody incidents

For each polling command failure, keep the UTC failure time and any Kody
request ID, even on recovery. If the error has no timestamp, use the
command's UTC start and end as a window when known. Never substitute the
time you read the error or Parallel's run timestamps.

Before diagnosing an unexplained Kody failure, look for an incident notice
in the existing `execute` error, then check the banner if you already have
a signed-in Kody page. Otherwise mark the banner unchecked. Report any
notice. Don't sign in, wait for recovery or change the retry rules above.
Stop immediately on exhaustion. An incident can go unannounced.

For past failures, compare the UTC time or window with the affected
service's 90-day history and incident log on [Kody status](https://status.kody.codes/).
Without timing, leave the match unknown. A match alone can't establish
the cause, and a gap in the log can't rule out an incident.

## Publishing

The package is publish-locked on Kody, so Kody refuses any push to its
`main`. A change goes live only when the user merges a Kody merge request on
the website. The API cannot merge it (`owner_must_merge`).

For support, record the outcome, each UTC failure time and any request IDs
printed on `dev check` stderr, including retry IDs even when the check
passes. Follow "Kody incidents" above for missing times and past failures.
Omit raw logs and secrets.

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

Use local `execute` for these checks. Kody's run record pricing above
also applies to local execution. Save `live-check.js` outside this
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

Never automatically rerun `live-check.js` after a failure. It makes paid
calls. Only the subsequent status command uses the polling retry rules.

In the summary expect `results` above 0, `read` equal to 1, a `runId`, `processor` equal to
`lite`, `refusals.processor` equal to `invalid_input`, `refusals.budget`
equal to `budget`, and `counted` equal to 11, unless
another caller made a paid call at the same time. If the
first call throws a budget error, today's budget is already spent: stop and
tell the user. Then run `research-poll.js` from "Poll in one local run" above
with that `runId`. In `structuredContent.result`, expect `done` to be true,
`output.type` to be `text`, and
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
`from: '@danj/parallel'`. Expect `status: 'ready'`.

If a ready key uses an unexpected account, a request returns 401 or the
key has expired, check Credentials in the intended workspace for the key
Kody selected for the running package and the rule that selected it.
If the key is wrong or unclear, report the name and rule when available, never the value. Ask
the user to confirm the intended key in Credentials and stop. Don't
change the header, remap the need or send a replacement link.

For a confirmed intended key with `status: 'expired'`, follow the replacement
instructions in "Rules" without remapping the need. For a 401, check the
`x-api-key` inject first. If it needs correction, follow "Rules" for approval
and the matching ID. If the inject is correct and the key needs replacement,
follow "Rules" for that key's name.

For an unbound need, `nearMisses` says why each same-named key did not
match. Then check the key's provider and inject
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
| 401 | The key is missing or wrong, or its inject is not the `x-api-key` header | Follow "Credential errors" to confirm the selected key before checking its inject or suggesting replacement |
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
