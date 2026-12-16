// Runs as a package export on local Kody, with its real package storage and
// credential client. See scripts/mock-check.mjs.
import { kody, packageContext } from 'kody:runtime'

import budgetSet from '../../src/budget-set.js'
import researchOptions from '../../src/research-options.js'
import researchStart from '../../src/research-start.js'

/** The code of the refusal, and of the Kody error under a failed request. */
async function refusal(input) {
  try {
    return await researchStart({ input: 'What is Parallel?', ...input })
  } catch (error) {
    return [error.code ?? error.message, error.cause?.cause?.code].filter(Boolean).join(' < ')
  }
}

async function spent() {
  const { spentMills, pools } = await researchOptions({})
  return { spentMills, pools }
}

export default async function main() {
  const pool = { key: 'mock', budgetMills: 5 }
  const noKey = [await refusal({ processor: 'lite' }), await spent()]
  // Package code cannot give a key its allowed hosts, so Kody refuses to send
  // this one anywhere: each start below is charged and then fails.
  await kody.secretSet({ name: 'parallel-api-key', scope: 'package', package_id: packageContext.packageId, value: 'fake-parallel-key' })
  const charged = [await refusal({ processor: 'lite', pool }), await spent()]
  const poolSpent = [await refusal({ processor: 'lite', pool }), await spent()]
  const { budgetMills } = await budgetSet({ budgetMills: 15 })
  const fallback = [await refusal({ processor: 'pro', fallbackProcessor: 'base' }), await spent()]
  const budgetSpent = [await refusal({ processor: 'lite' }), await spent()]
  return { noKey, charged, poolSpent, budgetMills, fallback, budgetSpent }
}
