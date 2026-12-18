export function packageStorage() {
  if (!globalThis.kodyStorage) throw new Error('test did not call stubStorage()')
  return globalThis.kodyStorage
}

/**
 * Like Kody's `credential(key)`: a client whose `fetch` sends the request
 * through `globalThis.fetch` with the credential's inject header, which
 * replaces a caller header of the same name. The stub injects
 * `injected:<key>` as `x-api-key`, the inject the owner sets on
 * `parallel-api-key`. Like Kody's gateway, it refuses a request whose URL
 * or body quotes `{{secret:…}}` unless the request carries
 * `x-kody-secret-resolution: headers-only` or `off`, and strips that
 * header. Set `globalThis.kodyCredentialError` to make the open fail, or
 * `globalThis.kodyCredentialStall` to make it never settle.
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
      const quoted = /\{\{secret:([^}]*)\}\}/.exec(`${url} ${init.body ?? ''}`)
      if (quoted && resolution !== 'headers-only' && resolution !== 'off') {
        throw Object.assign(new Error(`Secret "${quoted[1]}" was not found.`), { name: 'KodyGatewayError', code: 'gateway_failed' })
      }
      headers.set('x-api-key', `injected:${key}`)
      return globalThis.fetch(url, { ...init, headers })
    },
  }
}
