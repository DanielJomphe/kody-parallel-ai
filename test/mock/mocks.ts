// Parallel's answers for scripts/mock-check.mjs, which copies this file to
// `.kody/mocks.ts`. Any request it does not list fails, so nothing reaches
// Parallel.
import { http, HttpResponse } from 'msw'

const run = {
	run_id: 'trun_mock',
	status: 'completed',
	is_active: false,
	processor: 'lite',
	created_at: '2026-12-16T12:00:00Z',
	modified_at: '2026-12-16T12:00:09Z',
	interaction_id: 'int_mock',
}

export const handlers = [
	http.get('https://api.parallel.ai/v1/tasks/runs/trun_mock', () => HttpResponse.json(run)),
	http.get('https://api.parallel.ai/v1/tasks/runs/trun_mock/result', () =>
		HttpResponse.json({ run, output: { type: 'text', content: 'A mock report.', basis: [] } }),
	),
]
