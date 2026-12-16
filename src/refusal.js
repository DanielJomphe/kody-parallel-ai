/**
 * An expected refusal. Callers and Kody's run records tell refusals apart by
 * the stable `name` and `code`, never by the message. The codes are listed in
 * `AGENTS.md` "Errors". An unexpected failure is thrown as it came.
 *
 * @param {string} name such as `BudgetError`
 * @param {string} code snake_case, such as `budget`
 * @param {string} message
 * @param {ErrorOptions} [options]
 */
export function refusal(name, code, message, options) {
  return Object.assign(new Error(message, options), { name, code })
}
