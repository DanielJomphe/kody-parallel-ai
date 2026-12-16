// Runs outside the package, with the CLI's fake key and Parallel's answers
// from mocks.ts. See scripts/mock-check.mjs.
import researchGet from 'kody:@danj/parallel/research-get'

export default function main() {
  return researchGet({ runId: 'trun_mock' })
}
