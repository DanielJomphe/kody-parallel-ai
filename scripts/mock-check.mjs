// Runs the budget and research exports in Kody's local runtime (`--target mock`), which `npm test` replaces with stubs:
// `node scripts/mock-check.mjs`, after `npm ci`. It works on a temporary copy, sends nothing to Parallel and spends
// nothing. One run cannot cover both halves (CLI 3.88.0): a package export gets real storage, but no key it may send;
// a file outside the package gets a key it may send, but no storage.
// - charge: test/mock/charge.js starts runs against real package storage and the real credential client.
// - reply: test/mock/reply.js reads a finished run through the fake key and the answers in test/mock/mocks.ts.
// It does not reproduce a package app's refusal of an AbortSignal ("AbortSignal serialization is not enabled.").
// Ends status=pass, exit 0; status=fail, exit 1; status=blocked when the setup failed or a run gave no result, exit 3.
// An interrupted run leaves its folder in the temp folder and one under mock-sessions in the CLI's cache.
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'

const pools = { mock: 5 }
const CHECKS = [
	{
		name: 'charge',
		args: ['--invoke', './mock-charge'],
		expected: {
			noKey: ['credential_unbound', { spentMills: 0, pools: {} }],
			charged: ['run_unconfirmed < host_not_allowed', { spentMills: 5, pools }],
			poolSpent: ['budget', { spentMills: 5, pools }],
			budgetMills: 15,
			fallback: ['run_unconfirmed < host_not_allowed', { spentMills: 15, pools }],
			budgetSpent: ['budget', { spentMills: 15, pools }],
		},
	},
	{
		name: 'reply',
		args: ['--file', 'test/mock/reply.js'],
		expected: {
			runId: 'trun_mock',
			status: 'completed',
			processor: 'lite',
			createdAt: '2026-12-16T12:00:00Z',
			modifiedAt: '2026-12-16T12:00:09Z',
			done: true,
			next: 'Read output. output.basis holds the citations.',
			output: { type: 'text', content: 'A mock report.', basis: [] },
		},
	},
]

const root = join(import.meta.dirname, '..')
const work = join(tmpdir(), `parallel-mock-check-${randomUUID()}`)
const tree = join(work, 'tree')
// The CLI opens only the fake keys in its session file, and has no command that adds one.
const cache = process.env.KODY_CACHE_DIR || (process.platform === 'darwin' ? join(homedir(), 'Library/Caches/kody') : join(process.env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'kody'))
const session = join(cache, 'mock-sessions', basename(work))
const env = { ...process.env, KODY_MOCK_SESSION_ID: basename(work), KODY_DEV_STATE_DIR: join(work, 'state') }

function prepare() {
	for (const path of ['src', 'test', 'node_modules', 'package.json', 'README.md', 'AGENTS.md']) {
		cpSync(join(root, path), join(tree, path), { recursive: true })
	}
	mkdirSync(join(tree, '.kody'))
	cpSync(join(tree, 'test/mock/mocks.ts'), join(tree, '.kody/mocks.ts'))
	const manifest = JSON.parse(readFileSync(join(tree, 'package.json'), 'utf8'))
	manifest.exports['./mock-charge'] = { default: './test/mock/charge.js' }
	writeFileSync(join(tree, 'package.json'), JSON.stringify(manifest))
	const key = { id: 'cred_mock_parallel', name: 'parallel-api-key', kind: 'secret', hosts: ['api.parallel.ai'], scope: 'personal', mockValue: 'fake-parallel-key' }
	const now = new Date().toISOString()
	mkdirSync(session, { recursive: true })
	writeFileSync(
		join(session, 'state.json'),
		JSON.stringify({ version: 1, sessionId: basename(work), createdAt: now, updatedAt: now, packageStorage: {}, credentials: { [key.name]: key }, searchCatalog: [] }),
	)
}

/** @returns {'pass' | 'fail' | 'blocked'} */
function run({ name, args, expected }) {
	const { status, stdout, stderr } = spawnSync('npx', ['--yes', '@kodycodes/cli@latest', 'execute', '--target', 'mock', ...args, '--json'], { cwd: tree, env, encoding: 'utf8', timeout: 120_000 })
	let answer
	try {
		answer = JSON.parse(stdout).structuredContent
	} catch {
		// The CLI printed no answer: the run did not finish.
	}
	if (!answer) {
		console.error(`mock-check: ${name}: blocked (exit ${status})\n${stdout ?? ''}${stderr ?? ''}`)
		return 'blocked'
	}
	if (answer.error === undefined && isDeepStrictEqual(answer.result, expected)) {
		console.log(`mock-check: ${name}: pass`)
		return 'pass'
	}
	console.error(`mock-check: ${name}: fail\ngot      ${JSON.stringify(answer.error ?? answer.result)}\nexpected ${JSON.stringify(expected)}`)
	return 'fail'
}

let verdict = 'blocked'
let reason = 'setup'
try {
	prepare()
	const verdicts = CHECKS.map((check) => [check.name, run(check)])
	verdict = ['fail', 'blocked', 'pass'].find((v) => verdicts.some(([, got]) => got === v))
	reason = verdicts.filter(([, got]) => got === verdict).map(([name]) => name).join(', ')
} catch (error) {
	console.error('mock-check:', error)
}
for (const folder of [work, session]) {
	try {
		rmSync(folder, { recursive: true, force: true })
	} catch (error) {
		// A failed cleanup only warns: it leaves the verdict as it was.
		console.error(`mock-check: could not remove ${folder}:`, error)
	}
}
console.log(`status=${verdict}`)
if (verdict !== 'pass') console.log(`reason=${reason}`)
process.exitCode = { pass: 0, fail: 1, blocked: 3 }[verdict]
