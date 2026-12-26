import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { db, type Sql } from './db.ts'
import { AppError } from './errors.ts'

export type Session = { access: string; refresh: string }
export type AuthUser = { id: string; email: string; name: string }
export type Profile = AuthUser & { role: 'attendee' | 'organiser' }

interface AuthProvider {
  /** Returns null when the person must confirm their email first. */
  signUp(email: string, password: string, name: string): Promise<Session | null>
  signIn(email: string, password: string): Promise<Session>
  /** Where to send the browser to choose a Google account. */
  googleUrl(callback: string, challenge: string): string
  /** Swaps the one-time code Google login comes back with for a session. */
  finishGoogle(code: string, verifier: string, callback: string): Promise<Session>
  user(access: string): Promise<AuthUser | null>
  refresh(token: string): Promise<Session | null>
  signOut(access: string): Promise<void>
}

/** New email accounts need a confirmation email. Supabase's own sender only
 *  reaches the project team, so sign-up stays closed until EMAIL_SIGNUP=on. */
export const signupOpen = () => process.env.AUTH === 'fake' || process.env.EMAIL_SIGNUP === 'on'

/** With these set, Google sends people straight back to this site, so its page
 *  names this site. Without them, the login goes through Supabase's address. */
function googleClient() {
  const { GOOGLE_CLIENT_ID: id, GOOGLE_CLIENT_SECRET: secret } = process.env
  return id && secret ? { id, secret } : null
}

function supabase(url: string, key: string): AuthProvider {
  const call = (path: string, init: { body?: unknown; token?: string } = {}) =>
    fetch(`${url.replace(/\/$/, '')}/auth/v1${path}`, {
      method: init.body ? 'POST' : 'GET',
      headers: { apikey: key, 'content-type': 'application/json', ...(init.token && { authorization: `Bearer ${init.token}` }) },
      body: init.body ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(10_000),
    })
  const session = (d: any): Session => ({ access: d.access_token, refresh: d.refresh_token })
  const fail = (d: any, fallback: string) => {
    const code = d.error_code ?? d.code
    if (code === 'email_not_confirmed') return new AppError(403, code, 'Open the link we emailed you, then log in.')
    if (String(code).startsWith('over_')) return new AppError(429, 'slow_down', 'Too many attempts. Wait a minute and try again.')
    if (code === 'weak_password') return new AppError(400, code, 'Choose a longer or less common password.')
    if (code === 'user_already_exists') return new AppError(409, code, 'That email already has an account. Log in instead.')
    return new AppError(400, 'auth_failed', fallback)
  }
  return {
    async signUp(email, password, name) {
      const res = await call('/signup', { body: { email, password, data: { name } } })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw fail(d, 'We could not create that account. Check the email address.')
      return d.access_token ? session(d) : null
    },
    async signIn(email, password) {
      const res = await call('/token?grant_type=password', { body: { email, password } })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw fail(d, 'That email and password do not match.')
      return session(d)
    },
    googleUrl(callback, challenge) {
      const own = googleClient()
      if (own) return `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
        client_id: own.id, redirect_uri: callback, response_type: 'code', scope: 'openid email profile',
        code_challenge: challenge, code_challenge_method: 'S256', prompt: 'select_account',
      })}`
      return `${url.replace(/\/$/, '')}/auth/v1/authorize?${new URLSearchParams({
        provider: 'google', redirect_to: callback, code_challenge: challenge, code_challenge_method: 's256',
      })}`
    },
    async finishGoogle(code, verifier, callback) {
      const own = googleClient()
      if (own) {
        const swap = await fetch('https://oauth2.googleapis.com/token', {
          method: 'POST',
          body: new URLSearchParams({
            grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: callback, client_id: own.id, client_secret: own.secret,
          }),
          signal: AbortSignal.timeout(10_000),
        })
        const google = await swap.json().catch(() => ({}))
        if (!swap.ok || !google.id_token) throw new AppError(400, 'auth_failed', `Google refused the code (${google.error ?? swap.status}).`)
        // Supabase checks Google's signature and that the token was made for this app.
        const res = await call('/token?grant_type=id_token', { body: { provider: 'google', id_token: google.id_token, access_token: google.access_token } })
        const d = await res.json().catch(() => ({}))
        if (!res.ok) throw fail(d, 'Supabase refused the Google login.')
        return session(d)
      }
      const res = await call('/token?grant_type=pkce', { body: { auth_code: code, code_verifier: verifier } })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw fail(d, 'Google login did not finish.')
      return session(d)
    },
    async user(access) {
      const res = await call('/user', { token: access })
      if (res.status >= 500 || res.status === 429) throw new AppError(503, 'login_down', 'Login is not responding. Try again in a moment.')
      if (!res.ok) return null
      const u = await res.json()
      return { id: u.id, email: u.email.toLowerCase(), name: String(u.user_metadata?.name || u.email.split('@')[0]).slice(0, 80) }
    },
    async refresh(token) {
      const res = await call('/token?grant_type=refresh_token', { body: { refresh_token: token } })
      return res.ok ? session(await res.json()) : null
    },
    async signOut(access) { await call('/logout?scope=local', { body: {}, token: access }) },
  }
}

/** In-memory accounts so the app runs without a Supabase project. Development only. */
function fakeAuth(): AuthProvider {
  const g = globalThis as { __fakeAuth?: { users: Map<string, any>; sessions: Map<string, string> } }
  const { users, sessions } = (g.__fakeAuth ??= { users: new Map(), sessions: new Map() })
  const hash = (p: string, salt: string) => scryptSync(p, salt, 32)
  const start = (email: string) => {
    const access = randomBytes(24).toString('hex')
    sessions.set(access, email)
    return { access, refresh: access }
  }
  return {
    async signUp(email, password, name) {
      if (users.has(email)) throw new AppError(409, 'user_already_exists', 'That email already has an account. Log in instead.')
      const h = createHash('sha256').update(email).digest('hex')
      const id = `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`
      const salt = randomBytes(8).toString('hex')
      users.set(email, { id, email, name, salt, hash: hash(password, salt) })
      return start(email)
    },
    async signIn(email, password) {
      const u = users.get(email)
      if (!u || !timingSafeEqual(u.hash, hash(password, u.salt))) throw new AppError(400, 'auth_failed', 'That email and password do not match.')
      return start(email)
    },
    googleUrl: (callback) => `${callback}?code=practice`,
    async finishGoogle() {
      const email = 'google.user@fest.test'
      return users.has(email) ? start(email) : (await this.signUp(email, randomBytes(16).toString('hex'), 'Practice Google User'))!
    },
    async user(access) {
      const u = users.get(sessions.get(access) ?? '')
      return u ? { id: u.id, email: u.email, name: u.name } : null
    },
    async refresh() { return null },
    async signOut(access) { sessions.delete(access) },
  }
}

export function auth(): AuthProvider {
  if (process.env.AUTH === 'fake') {
    if (process.env.NODE_ENV === 'production') throw new Error('AUTH=fake is not allowed in production')
    return fakeAuth()
  }
  const { SUPABASE_URL: url, SUPABASE_ANON_KEY: key } = process.env
  if (!url || !key) throw new Error('Supabase settings are not set')
  return supabase(url, key)
}

// Remember checked logins for 30 seconds, so a rush of clicks does not turn
// into a rush of calls to Supabase. Roles are always read from our database.
const recent = new Map<string, { user: AuthUser; until: number }>()

export function forget(access: string) { recent.delete(access) }

async function verified(access: string) {
  const hit = recent.get(access)
  if (hit && hit.until > Date.now()) return hit.user
  const user = await auth().user(access)
  if (user) {
    if (recent.size > 5000) recent.clear()
    recent.set(access, { user, until: Date.now() + 30_000 })
  }
  return user
}

/** Finds the person's profile, or creates it on their first visit. A page makes
 *  several requests at once, so two of them may try to create it together:
 *  the loser does nothing and reads the winner's row. */
export async function profileFor(sql: Sql, user: AuthUser): Promise<Profile> {
  const find = () => sql<Profile[]>`select id, email, name, role from profiles where id = ${user.id}`
  let [p] = await find()
  if (!p) {
    await sql`insert into profiles (id, email, name) values (${user.id}, ${user.email}, ${user.name}) on conflict do nothing`
    ;[p] = await find()
  }
  if (!p) throw new AppError(409, 'email_taken', 'This email already belongs to another account here.')
  return p
}

/** The signed-in person, plus a new session if the old one had to be renewed. */
export async function identify(access?: string, refresh?: string): Promise<{ profile: Profile | null; renewed?: Session }> {
  let user = access ? await verified(access) : null
  let renewed: Session | undefined
  if (!user && refresh) {
    renewed = (await auth().refresh(refresh)) ?? undefined
    user = renewed ? await verified(renewed.access) : null
  }
  if (!user) return { profile: null }
  return { profile: await profileFor(db(), user), renewed }
}
