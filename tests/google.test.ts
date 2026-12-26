import { createHash } from 'node:crypto'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { handleApi } from '../src/server/api.ts'

const site = 'https://tickets.example'
const get = (path: string, cookie = '') =>
  handleApi(new Request(site + path, { headers: { host: 'tickets.example', 'x-forwarded-proto': 'https', cookie } }))

beforeEach(() => {
  vi.stubEnv('AUTH', 'supabase')
  vi.stubEnv('SUPABASE_URL', 'https://project.supabase.co')
  vi.stubEnv('SUPABASE_ANON_KEY', 'anon')
  vi.stubEnv('GOOGLE_CLIENT_ID', ''); vi.stubEnv('GOOGLE_CLIENT_SECRET', '')
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

test('sends people to Google with only the hash of the secret', async () => {
  const res = await get('/api/google')
  const to = new URL(res.headers.get('location')!)
  const verifier = res.headers.get('set-cookie')!.match(/fest_v=([^;]+)/)![1]
  expect(res.status).toBe(303)
  expect(to.origin + to.pathname).toBe('https://project.supabase.co/auth/v1/authorize')
  expect(to.searchParams.get('provider')).toBe('google')
  expect(to.searchParams.get('redirect_to')).toBe(`${site}/api/google/callback`)
  expect(to.searchParams.get('code_challenge')).toBe(createHash('sha256').update(verifier).digest('base64url'))
  expect(to.href).not.toContain(verifier)
})

test('swaps the code for a session kept in httpOnly cookies', async () => {
  const call = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ access_token: 'AAA', refresh_token: 'RRR' }))
  vi.stubGlobal('fetch', call)
  const res = await get('/api/google/callback?code=one-time', 'other=1; fest_v=secret')
  expect(call.mock.calls[0][0]).toBe('https://project.supabase.co/auth/v1/token?grant_type=pkce')
  expect(JSON.parse(call.mock.calls[0][1].body as string)).toEqual({ auth_code: 'one-time', code_verifier: 'secret' })
  expect(res.headers.get('location')).toBe('/seats')
  const cookies = res.headers.getSetCookie()
  expect(cookies.find((c) => c.startsWith('fest_a=AAA'))).toContain('HttpOnly')
  expect(cookies.find((c) => c.startsWith('fest_v='))).toContain('Max-Age=0')
})

test('a code without the matching browser cookie does not log anyone in', async () => {
  const call = vi.fn()
  vi.stubGlobal('fetch', call)
  const res = await get('/api/google/callback?code=planted')
  expect(call).not.toHaveBeenCalled()
  expect(res.headers.get('location')).toBe('/login?problem=google')
  expect(res.headers.getSetCookie().some((c) => c.startsWith('fest_a='))).toBe(false)
})

test('cancelled or rejected logins go back to the login page', async () => {
  expect((await get('/api/google/callback?error=access_denied', 'fest_v=s')).headers.get('location')).toBe('/login?problem=google')
  vi.stubGlobal('fetch', async () => Response.json({ error_code: 'flow_state_expired' }, { status: 400 }))
  expect((await get('/api/google/callback?code=old', 'fest_v=s')).headers.get('location')).toBe('/login?problem=google')
})

test('with its own Google client, people come straight back to this site', async () => {
  vi.stubEnv('GOOGLE_CLIENT_ID', 'client'); vi.stubEnv('GOOGLE_CLIENT_SECRET', 'hush')
  const start = await get('/api/google')
  const to = new URL(start.headers.get('location')!)
  const verifier = start.headers.get('set-cookie')!.match(/fest_v=([^;]+)/)![1]
  expect(to.origin).toBe('https://accounts.google.com')
  expect(to.searchParams.get('redirect_uri')).toBe(`${site}/api/google/callback`)
  expect(to.searchParams.get('code_challenge')).toBe(createHash('sha256').update(verifier).digest('base64url'))
  expect(to.href).not.toMatch(/hush/)
  expect(to.href).not.toContain(verifier)

  const call = vi.fn(async (url: string, _init: RequestInit) =>
    Response.json(url.includes('googleapis') ? { id_token: 'III', access_token: 'GGG' } : { access_token: 'AAA', refresh_token: 'RRR' }))
  vi.stubGlobal('fetch', call)
  const res = await get('/api/google/callback?code=one-time', `fest_v=${verifier}`)
  const sent = call.mock.calls[0][1].body as URLSearchParams
  expect(sent.get('code_verifier')).toBe(verifier)
  expect(sent.get('redirect_uri')).toBe(`${site}/api/google/callback`)
  expect(call.mock.calls[1][0]).toBe('https://project.supabase.co/auth/v1/token?grant_type=id_token')
  expect(JSON.parse(call.mock.calls[1][1].body as string)).toEqual({ provider: 'google', id_token: 'III', access_token: 'GGG' })
  expect(res.headers.get('location')).toBe('/seats')
  expect(res.headers.getSetCookie().find((c) => c.startsWith('fest_a=AAA'))).toContain('HttpOnly')

  vi.stubGlobal('fetch', async () => Response.json({ error: 'invalid_grant' }, { status: 400 }))
  expect((await get('/api/google/callback?code=old', 'fest_v=s')).headers.get('location')).toBe('/login?problem=google')
})

test('email sign-up stays closed until an email sender is connected', async () => {
  vi.stubEnv('EMAIL_SIGNUP', '')
  const call = vi.fn()
  vi.stubGlobal('fetch', call)
  const res = await handleApi(new Request(site + '/api/signup', { method: 'POST', body: JSON.stringify({ email: 'a@b.test', password: 'long enough', name: 'A' }), headers: { host: 'tickets.example', 'content-type': 'application/json' } }))
  expect(res.status).toBe(403)
  expect(call).not.toHaveBeenCalled()
})
