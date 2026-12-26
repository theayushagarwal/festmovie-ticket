import { createHash, randomBytes } from 'node:crypto'
import { EVENT } from '../lib/event.ts'
import { auth, forget, identify, type Profile, type Session, signupOpen } from './auth.ts'
import { bookingFor, cancelHold, ordersFor, reserveSeats, seatMap, seatsOf } from './booking.ts'
import { db } from './db.ts'
import { AppError } from './errors.ts'
import { FakeGateway, gateway, signatureMatches } from './gateway.ts'
import { checkIn, dashboard, undoCheckIn } from './gate.ts'
import { limit } from './limit.ts'
import { checkEverything, checkOrder, orderFor, settle } from './payments.ts'

type Ctx = { body: any; id: string; me: () => Profile; organiser: () => Profile; cookies: string[]; access?: string; ip: string }
type Handler = (c: Ctx) => Promise<unknown>

const secure = () => (process.env.NODE_ENV === 'production' ? '; Secure' : '')
const cookie = (name: string, value: string, maxAge: number) =>
  `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure()}`
const sessionCookies = (s: Session) => [cookie('fest_a', s.access, 3600), cookie('fest_r', s.refresh, 60 * 60 * 24 * 14)]

const bad = (message: string) => new AppError(400, 'bad_request', message)
const text = (v: unknown, label: string, max = 200) => {
  if (typeof v !== 'string' || !v.trim() || v.length > max) throw bad(`Enter ${label}.`)
  return v.trim()
}
const uuid = (v: unknown) => {
  if (typeof v !== 'string' || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v)) throw new AppError(404, 'not_found', 'That does not exist.')
  return v
}
const email = (v: unknown) => {
  const e = text(v, 'your email').toLowerCase()
  if (!/^\S+@\S+\.\S+$/.test(e)) throw bad('Enter a full email address.')
  return e
}

const routes: Record<string, Handler> = {
  'GET seats': async () => ({ seats: await seatMap(db()) }),
  'GET me': async (c) => {
    try {
      const me = c.me()
      return { me, signup: signupOpen(), ...(await seatsOf(db(), me.id)) }
    } catch (e) {
      if (e instanceof AppError && e.code === 'login') return { me: null, signup: signupOpen(), hold: null, owned: [] }
      throw e
    }
  },
  'POST signup': async (c) => {
    if (!signupOpen()) throw new AppError(403, 'signup_closed', 'New here? Use Continue with Google.')
    const password = typeof c.body.password === 'string' ? c.body.password : ''
    if (password.length < 8 || password.length > 72) throw bad('Use a password of 8 to 72 characters.')
    const address = email(c.body.email)
    // Generous, because a whole campus can share one address.
    await limit(db(), `signup ${c.ip}`, 200, 10)
    const s = await auth().signUp(address, password, text(c.body.name, 'your name', 80))
    if (s) c.cookies.push(...sessionCookies(s))
    return { confirmEmail: !s }
  },
  'POST login': async (c) => {
    const address = email(c.body.email)
    // Mostly counted per address and place, so a stranger guessing passwords
    // elsewhere does not lock the real person out.
    await limit(db(), `login ${address} ${c.ip}`, 10, 10)
    await limit(db(), `login ${address}`, 100, 10)
    const s = await auth().signIn(address, (text(c.body.password, 'your password'), c.body.password))
    c.cookies.push(...sessionCookies(s))
    return {}
  },
  'POST logout': async (c) => {
    if (c.access) { forget(c.access); await auth().signOut(c.access).catch(() => {}) }
    c.cookies.length = 0
    c.cookies.push(cookie('fest_a', '', 0), cookie('fest_r', '', 0))
    return {}
  },

  'POST bookings': async (c) => {
    const wanted = c.body.seats ?? null
    if (wanted !== null) {
      const real = Array.isArray(wanted) && wanted.every((n) => Number.isInteger(n) && n >= 1 && n <= EVENT.capacity)
      if (!real || !wanted.length || wanted.length > EVENT.maxSeats || new Set(wanted).size !== wanted.length)
        throw bad(`Pick 1 to ${EVENT.maxSeats} different seats.`)
    }
    return reserveSeats(db(), c.me().id, wanted)
  },
  'GET orders': async (c) => ({ orders: await ordersFor(db(), c.me().id) }),
  'GET bookings/:id': async (c) => ({ booking: await bookingFor(db(), c.me().id, uuid(c.id)) }),
  'POST bookings/:id/cancel': async (c) => { await cancelHold(db(), c.me().id, uuid(c.id)); return {} },
  'POST bookings/:id/order': async (c) => orderFor(db(), gateway(), c.me().id, uuid(c.id)),
  'POST bookings/:id/paid': async (c) => {
    const b = await bookingFor(db(), c.me().id, uuid(c.id))
    const paymentId = text(c.body.paymentId, 'a payment id')
    // The order id comes from our database, so a real payment for some other
    // order cannot be used to unlock this booking.
    if (!b.razorpay_order_id || !gateway().validCheckout(b.razorpay_order_id, paymentId, text(c.body.signature, 'a signature')))
      throw new AppError(400, 'bad_signature', 'We could not verify that payment.')
    return { result: await settle(db(), gateway(), await gateway().getPayment(paymentId)) }
  },
  'POST bookings/:id/check': async (c) => {
    await limit(db(), `check ${c.me().id}`, 30, 10) // each check is a call to Razorpay
    const b = await bookingFor(db(), c.me().id, uuid(c.id))
    return { result: b.razorpay_order_id ? await checkOrder(db(), gateway(), b.razorpay_order_id) : 'pending' }
  },

  'GET organiser': async (c) => { c.organiser(); return dashboard(db()) },
  'POST organiser/scan': async (c) => checkIn(db(), c.organiser().id, { code: text(c.body.code, 'a ticket code', 500) }),
  'POST organiser/admit': async (c) => checkIn(db(), c.organiser().id, { ticketId: uuid(c.body.ticketId) }),
  'POST organiser/undo': async (c) => { await undoCheckIn(db(), c.organiser().id, uuid(c.body.ticketId)); return {} },
  'POST organiser/check-payments': async (c) => { c.organiser(); return checkEverything(db(), gateway()) },

  // Local development only: pretend the person finished the Razorpay window.
  'POST dev/pay': async (c) => {
    const gw = gateway()
    if (!(gw instanceof FakeGateway)) throw new AppError(404, 'not_found', 'Not found.')
    const b = await bookingFor(db(), c.me().id, uuid(c.body.bookingId))
    const p = gw.pay(b.razorpay_order_id, b.amount_paise, c.body.fail ? 'failed' : 'captured')
    return { paymentId: p.id, signature: p.signature }
  },
}

async function webhook(request: Request) {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET
  const raw = await request.text()
  if (!secret || !signatureMatches(secret, raw, request.headers.get('x-razorpay-signature') ?? ''))
    throw new AppError(400, 'bad_signature', 'Bad signature.')
  const event = JSON.parse(raw)
  const id = event.payload?.payment?.entity?.id
  if (['payment.captured', 'payment.authorized', 'order.paid'].includes(event.event) && id) {
    try {
      await settle(db(), gateway(), await gateway().getPayment(id))
    } catch (e) {
      // Not one of our orders: accept it, or Razorpay would resend it for a day.
      if (!(e instanceof AppError && e.code === 'unknown_order')) throw e
    }
  }
  return { ok: true }
}

/**
 * Google login. The browser keeps a secret in a cookie and
 * Google gets only its hash, so a stolen or planted code is useless.
 */
async function google(request: Request, url: URL, step: string) {
  const go = (to: string, cookies: string[]) => {
    const headers = new Headers({ location: to, 'cache-control': 'no-store' })
    for (const c of cookies) headers.append('set-cookie', c)
    return new Response(null, { status: 303, headers })
  }
  const host = request.headers.get('x-forwarded-host')?.split(',')[0].trim() ?? request.headers.get('host') ?? url.host
  const proto = request.headers.get('x-forwarded-proto')?.split(',')[0] ?? url.protocol.replace(':', '')
  const callback = `${proto}://${host}/api/google/callback`
  try {
    if (step === 'start') {
      const verifier = randomBytes(32).toString('base64url')
      const challenge = createHash('sha256').update(verifier).digest('base64url')
      return go(auth().googleUrl(callback, challenge), [cookie('fest_v', verifier, 600)])
    }
    const verifier = request.headers.get('cookie')?.match(/(?:^|; )fest_v=([^;]+)/)?.[1]
    const code = url.searchParams.get('code')
    if (!code || !verifier) return go('/login?problem=google', [cookie('fest_v', '', 0)])
    return go('/seats', [...sessionCookies(await auth().finishGoogle(code, verifier, callback)), cookie('fest_v', '', 0)])
  } catch (e) {
    console.error('Google login failed:', e instanceof Error ? e.message : e)
    return go('/login?problem=google', [cookie('fest_v', '', 0)])
  }
}

const reply = (status: number, data: unknown, cookies: string[] = []) => {
  const headers = new Headers({ 'content-type': 'application/json', 'cache-control': 'no-store' })
  for (const c of cookies) headers.append('set-cookie', c)
  return new Response(JSON.stringify(data), { status, headers })
}

export async function handleApi(request: Request): Promise<Response> {
  const cookies: string[] = []
  try {
    const url = new URL(request.url)
    const path = url.pathname.replace(/^\/api\//, '').replace(/\/$/, '')
    if (request.method === 'POST' && path === 'webhooks/razorpay') return reply(200, await webhook(request))

    if (request.method === 'GET' && path === 'google') return await google(request, url, 'start')
    if (request.method === 'GET' && path === 'google/callback') return await google(request, url, 'callback')

    const [, id] = path.match(/^bookings\/([^/]+)/) ?? []
    const handler = routes[`${request.method} ${id ? path.replace(id, ':id') : path}`]
    if (!handler) throw new AppError(404, 'not_found', 'Not found.')

    let body: any = {}
    if (request.method === 'POST') {
      // A form on another site cannot send this content type, and browsers
      // always say which site a request came from.
      const origin = request.headers.get('origin')
      const host = request.headers.get('x-forwarded-host')?.split(',')[0].trim() ?? request.headers.get('host')
      if (!request.headers.get('content-type')?.startsWith('application/json') || (origin && origin.replace(/^https?:\/\//, '') !== host))
        throw new AppError(403, 'wrong_origin', 'That request did not come from this site.')
      body = await request.json().catch(() => null)
      if (!body || typeof body !== 'object') throw bad('That request was not readable.')
    }

    const jar = Object.fromEntries((request.headers.get('cookie') ?? '').split(/;\s*/).map((p) => p.split(/=(.*)/s).slice(0, 2)))
    const ip = (request.headers.get('x-real-ip') ?? request.headers.get('x-forwarded-for')?.split(',')[0] ?? 'local').trim()
    const isPublic = ['seats', 'login', 'signup', 'logout'].includes(path)
    const who = isPublic ? { profile: null } : await identify(jar.fest_a, jar.fest_r)
    if ('renewed' in who && who.renewed) cookies.push(...sessionCookies(who.renewed))
    const me = () => {
      if (!who.profile) throw new AppError(401, 'login', 'Log in to continue.')
      return who.profile
    }
    const organiser = () => {
      if (me().role !== 'organiser') throw new AppError(403, 'organisers_only', 'Only organisers can do that.')
      return me()
    }
    const answer = reply(200, await handler({ body, id, me, organiser, cookies, access: ('renewed' in who && who.renewed?.access) || jar.fest_a, ip }), cookies)
    // The seat map is the same for everyone. Letting the host reuse it for one
    // second means a crowd watching it costs one database query, not hundreds.
    if (path === 'seats') answer.headers.set('cache-control', 'public, max-age=0, s-maxage=1, stale-while-revalidate=2')
    return answer
  } catch (e) {
    if (e instanceof AppError) return reply(e.status, { error: e.message, code: e.code }, cookies)
    console.error(e)
    return reply(500, { error: 'Something broke on our side. Try again.', code: 'server' }, cookies)
  }
}
