export function packageStorage() {
  if (!globalThis.kodyStorage) throw new Error('test did not call stubStorage()')
  return globalThis.kodyStorage
}

/**
 * Like Kody's `credential(key)`: a client whose `fetch` sends the request
 * through `globalThis.fetch` with the credential's inject header, which
 * replaces a caller header of the same name. The stub injects
 * `injected:<key>` as `x-api-key`, the inject the owner sets on
 * `parallel-api-key`. Like Kody's gateway, it strips the header
 * `x-kody-secret-resolution`, and unless that header is `headers-only` or
 * `off`, it reads each `{{secret:…}}` in the URL and body. `<key>` is the
 * only credential it knows, placed in headers only, as Kody places a new one:
 * quoting it is refused. Any other name is refused in the URL and sent as
 * written in the body. Set `globalThis.kodyCredentialError` to make the open
 * fail, or `globalThis.kodyCredentialStall` to make it never settle.
 */
export async function credential(key) {
  if (globalThis.kodyCredentialStall) return new Promise(() => {})
  if (globalThis.kodyCredentialError) throw globalThis.kodyCredentialError
  return {
    name: key,
    fetch(url, init = {}) {
      const headers = new Headers(init.headers)
      const resolution = headers.get('x-kody-secret-resolution')
      headers.delete('x-kody-secret-resolution')
      if (resolution !== 'headers-only' && resolution !== 'off') {
        const inUrl = quotedSecrets(url)
        if (inUrl.includes(key) || quotedSecrets(init.body).includes(key)) throw gatewayError(`Secret "${key}" is allowed in headers only.`)
        if (inUrl.length > 0) throw gatewayError(`Secret "${inUrl[0]}" was not found.`)
      }
      headers.set('x-api-key', `injected:${key}`)
      return globalThis.fetch(url, { ...init, headers })
    },
  }
}

/** The names that `text` quotes as `{{secret:…}}`. */
function quotedSecrets(text) {
  return Array.from(String(text ?? '').matchAll(/\{\{secret:([^}]*)\}\}/g), (match) => match[1])
}

function gatewayError(message) {
  return Object.assign(new Error(message), { name: 'KodyGatewayError', code: 'gateway_failed' })
}
