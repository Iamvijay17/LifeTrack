// The real UpdateBackend: the app's own Supabase session, the platform-administrator check, and signed URLs for the private bucket "app-releases".
// The supabase client is passed in (structurally typed) so this is tested with a fake one.
import { UpdateError } from './core'
import { classifyFailure, fetchJson, type UpdateBackend } from './service'

export const BUCKET = 'app-releases'

interface Result<T> { data: T | null; error: unknown; status?: number }
/** The few parts of supabase-js this needs. */
export interface SupabaseLike {
  auth: { getSession(): Promise<{ data: { session: { user: { id: string } } | null }; error: unknown }> }
  rpc(fn: string): PromiseLike<Result<unknown>>
  storage: { from(bucket: string): { createSignedUrl(path: string, expiresIn: number): Promise<Result<{ signedUrl: string }>> } }
}

type FetchFn = Parameters<typeof fetchJson>[1]

/** `client` is null when the app has no Supabase settings: nobody can be signed in, so the answer is "sign in". */
export function supabaseBackend(client: SupabaseLike | null, doFetch: FetchFn = fetch as unknown as FetchFn): UpdateBackend {
  const need = () => { if (!client) throw new UpdateError('not_signed_in'); return client }
  return {
    async session() {
      const { data, error } = await need().auth.getSession().catch((e: unknown) => ({ data: { session: null }, error: e }))
      // A failure to read the stored session is "not signed in", not "offline": nothing was asked of the network.
      return error ? null : data.session?.user.id ?? null
    },
    async isAdmin() {
      let res: Result<unknown>
      try { res = await need().rpc('is_platform_admin') } catch (e) { throw classifyFailure(e) }
      if (res.error) throw classifyFailure(res.error, res.status)
      return res.data === true
    },
    async signedUrl(objectName, expiresInSeconds) {
      let res: Result<{ signedUrl: string }>
      try { res = await need().storage.from(BUCKET).createSignedUrl(objectName, expiresInSeconds) } catch (e) { throw classifyFailure(e) }
      if (res.error || !res.data?.signedUrl) throw classifyFailure(res.error ?? {}, res.error ? res.status : 404)
      return res.data.signedUrl
    },
    getJson: (url) => fetchJson(url, doFetch),
  }
}
