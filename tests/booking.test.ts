import { randomUUID } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import EmbeddedPostgres from 'embedded-postgres'
import postgres from 'postgres'
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { auth, profileFor } from '../src/server/auth.ts'
import { createHmac } from 'node:crypto'
import { handleApi } from '../src/server/api.ts'
import { bookingFor, cancelHold, ordersFor, reserveSeats, seatMap } from '../src/server/booking.ts'
import { checkIn, dashboard, undoCheckIn } from '../src/server/gate.ts'
import { FakeGateway, gateway } from '../src/server/gateway.ts'
import { limit } from '../src/server/limit.ts'
import { checkEverything, checkOrder, orderFor, settle } from '../src/server/payments.ts'

let pg: EmbeddedPostgres
let sql: postgres.Sql
let gw: FakeGateway

const dir = mkdtempSync(join(tmpdir(), 'fest-'))

beforeAll(async () => {
  pg = new EmbeddedPostgres({
    databaseDir: dir, user: 'postgres', password: 'postgres',
    port: 5434, persistent: true, onLog: () => {},
  })
  await pg.initialise()
  await pg.start()
  sql = postgres('postgres://postgres:postgres@localhost:5434/postgres', { prepare: false, max: 40, onnotice: () => {} })
  await sql.unsafe(readFileSync('db/schema.sql', 'utf8'))
})
afterAll(async () => {
  await sql?.end()
  await pg?.stop()
  // Windows can hold on to the files for a while after Postgres stops. A
  // leftover temporary folder is harmless, so it does not fail the tests.
  for (let i = 0; i < 40; i++) {
    try { return await rm(dir, { recursive: true, force: true }) } catch { await new Promise((r) => setTimeout(r, 250)) }
  }
  console.warn(`Could not remove ${dir}`)
}, 20_000)

beforeEach(async () => {
  await sql`update seats set booking_id = null, held_until = null, sold = false`
  await sql`truncate attempts, gate_log, tickets, payments, bookings, profiles cascade`
  await sql`insert into seats (seat_no) select generate_series(1, 100) on conflict do nothing`
  gw = new FakeGateway()
})

async function people(n: number) {
  const rows = Array.from({ length: n }, (_, i) => ({ id: randomUUID(), email: `p${i}-${randomUUID()}@x.test`, name: `Person ${i}` }))
  await sql`insert into profiles ${sql(rows)}`
  return rows.map((r) => r.id)
}
const expireHold = async (id: string) => {
  await sql`update bookings set expires_at = now() - interval '1 second' where id = ${id}`
  await sql`update seats set held_until = now() - interval '1 second' where booking_id = ${id}`
}
async function hold(user: string, seats: number | number[] | null = null) {
  const b = await reserveSeats(sql, user, typeof seats === 'number' ? [seats] : seats)
  const o = await orderFor(sql, gw, user, b.id)
  return { ...b, ...o }
}
async function buy(user: string, seat: number | null = null) {
  const b = await hold(user, seat)
  expect(await settle(sql, gw, gw.pay(b.orderId, 19900))).toBe('confirmed')
  const paid = await bookingFor(sql, user, b.id)
  return { ...paid, code: paid.tickets[0].code as string }
}
const soldCount = async () => (await seatMap(sql)).filter((s) => s.state === 'sold').length

test('400 people rush 100 seats: exactly 100 get one each', async () => {
  const ids = await people(400)
  const tries = await Promise.allSettled(ids.map((id) => reserveSeats(sql, id, null)))
  const won = tries.filter((t) => t.status === 'fulfilled').map((t) => t.value.seatNos[0])
  expect(won.length).toBe(100)
  expect(new Set(won).size).toBe(100)
  for (const t of tries) if (t.status === 'rejected') expect(t.reason.code).toBe('seat_taken')
})

test('100 people click the same seat: one gets it', async () => {
  const tries = await Promise.allSettled((await people(100)).map((id) => reserveSeats(sql, id, [42])))
  expect(tries.filter((t) => t.status === 'fulfilled').length).toBe(1)
})

test('one person clicking 20 times holds one seat', async () => {
  const [u] = await people(1)
  const tries = await Promise.allSettled(Array.from({ length: 20 }, () => reserveSeats(sql, u, null)))
  expect(tries.filter((t) => t.status === 'fulfilled').length).toBe(1)
})

test('an abandoned hold frees the seat without any scheduled job', async () => {
  const [a, b] = await people(2)
  const first = await hold(a, 7)
  await expect(reserveSeats(sql, b, [7])).rejects.toMatchObject({ code: 'seat_taken' })
  await expireHold(first.id)
  expect((await reserveSeats(sql, b, [7])).seatNos).toEqual([7])
  expect((await bookingFor(sql, a, first.id)).status).toBe('expired')
})

test('browser and webhook report the same payment 20 times: one ticket, no refund', async () => {
  const [u] = await people(1)
  const b = await hold(u, 1)
  const pay = gw.pay(b.orderId, 19900)
  const results = await Promise.all(Array.from({ length: 20 }, () => settle(sql, gw, pay)))
  expect(new Set(results)).toEqual(new Set(['confirmed']))
  expect((await sql`select 1 from tickets`).length).toBe(1)
  expect(gw.payments.get(pay.id)!.refundedPaise).toBe(0)
})

test('late payment keeps the seat if it is still free', async () => {
  const [u] = await people(1)
  const b = await hold(u, 9)
  await expireHold(b.id)
  expect(await settle(sql, gw, gw.pay(b.orderId, 19900))).toBe('confirmed')
})

test('late payment is refunded in full if the seat has gone', async () => {
  const [a, c] = await people(2)
  const late = await hold(a, 9)
  await expireHold(late.id)
  await buy(c, 9)
  const pay = gw.pay(late.orderId, 19900)
  expect(await settle(sql, gw, pay)).toBe('refunded')
  expect(gw.payments.get(pay.id)!.refundedPaise).toBe(19900)
  expect(await soldCount()).toBe(1)
})

test('late payment racing a new buyer for the seat never sells it twice', async () => {
  for (let i = 1; i <= 25; i++) {
    const [a, c] = await people(2)
    const late = await hold(a, i)
    await expireHold(late.id)
    const pay = gw.pay(late.orderId, 19900)
    const [settled, taken] = await Promise.allSettled([settle(sql, gw, pay), reserveSeats(sql, c, [i])])
    expect(settled.status).toBe('fulfilled')
    const gotSeat = settled.status === 'fulfilled' && settled.value === 'confirmed'
    expect(gotSeat).toBe(taken.status === 'rejected')
    expect(gw.payments.get(pay.id)!.refundedPaise).toBe(gotSeat ? 0 : 19900)
  }
})

test('paying twice, paying the wrong amount and paying after release are refunded', async () => {
  const [a, b, c] = await people(3)
  const one = await hold(a)
  expect(await settle(sql, gw, gw.pay(one.orderId, 19900))).toBe('confirmed')
  expect(await settle(sql, gw, gw.pay(one.orderId, 19900))).toBe('refunded')
  const two = await hold(b)
  expect(await settle(sql, gw, gw.pay(two.orderId, 100))).toBe('refunded')
  const three = await hold(c)
  await cancelHold(sql, c, three.id)
  expect(await settle(sql, gw, gw.pay(three.orderId, 19900))).toBe('refunded')
  expect(await soldCount()).toBe(1)
})

test('a failed payment leaves the hold in place to try again', async () => {
  const [u] = await people(1)
  const b = await hold(u)
  expect(await settle(sql, gw, gw.pay(b.orderId, 19900, 'failed'))).toBe('pending')
  expect((await bookingFor(sql, u, b.id)).status).toBe('held')
  expect(await settle(sql, gw, gw.pay(b.orderId, 19900))).toBe('confirmed')
})

test('a payment nobody reported is found by asking Razorpay', async () => {
  const [a, b] = await people(2)
  const one = await hold(a)
  gw.pay(one.orderId, 19900)
  expect(await checkOrder(sql, gw, one.orderId)).toBe('confirmed')
  const two = await hold(b)
  gw.pay(two.orderId, 19900, 'authorized')
  expect(await checkEverything(sql, gw)).toMatchObject({ recovered: 1, failed: 0 })
  expect(await soldCount()).toBe(2)
})

test('a refund that fails is kept and retried, and money goes back once', async () => {
  const [u] = await people(1)
  const b = await hold(u)
  gw.refundsFail = true
  const pay = gw.pay(b.orderId, 100)
  expect(await settle(sql, gw, pay)).toBe('refund_due')
  expect((await dashboard(sql)).totals.refunds_due).toBe(1)
  gw.refundsFail = false
  await Promise.all([checkEverything(sql, gw), checkEverything(sql, gw)])
  expect(gw.payments.get(pay.id)!.refundedPaise).toBe(100)
  expect((await dashboard(sql)).totals.refunds_due).toBe(0)
})

test('two tabs opening checkout share one order', async () => {
  const [u] = await people(1)
  const b = await reserveSeats(sql, u, null)
  const orders = await Promise.all([1, 2, 3].map(() => orderFor(sql, gw, u, b.id)))
  expect(new Set(orders.map((o) => o.orderId)).size).toBe(1)
})

test('ten gates scanning one QR admit one person; undo allows re-entry', async () => {
  const [u, org] = await people(2)
  const { code } = await buy(u)
  const scans = await Promise.all(Array.from({ length: 10 }, () => checkIn(sql, org, { code })))
  expect(scans.filter((s) => s.result === 'admitted').length).toBe(1)
  expect(scans.filter((s) => s.result === 'already_used').length).toBe(9)
  expect((await checkIn(sql, org, { code: 'made-up' })).result).toBe('invalid')
  const [t] = await sql`select id from tickets`
  await undoCheckIn(sql, org, t.id)
  expect((await checkIn(sql, org, { ticketId: t.id })).result).toBe('admitted')
})

test("nobody can open or cancel another person's booking", async () => {
  const [a, b] = await people(2)
  const mine = await reserveSeats(sql, a, null)
  await expect(bookingFor(sql, b, mine.id)).rejects.toMatchObject({ code: 'not_found' })
  await expect(cancelHold(sql, b, mine.id)).rejects.toMatchObject({ code: 'not_found' })
})

test('one person cannot keep holding and releasing seats all day', async () => {
  const [a] = await people(1)
  for (let i = 0; i < 12; i++) await cancelHold(sql, a, (await reserveSeats(sql, a, null)).id)
  await expect(reserveSeats(sql, a, null)).rejects.toMatchObject({ code: 'slow_down' })
})

test('login attempts are limited, even when they arrive together', async () => {
  const tries = await Promise.allSettled(Array.from({ length: 30 }, () => limit(sql, 'login a@x.test', 10, 10)))
  expect(tries.filter((t) => t.status === 'fulfilled')).toHaveLength(10)
  await limit(sql, 'login someone-else@x.test', 10, 10)
  await sql`update attempts set since = now() - interval '11 minutes'`
  await limit(sql, 'login a@x.test', 10, 10)
})

test('my orders shows every booking and refund, and only to its owner', async () => {
  const [a, b] = await people(2)
  const late = await hold(a, 7)
  await expireHold(late.id)
  await buy(b, 7)
  expect(await settle(sql, gw, gw.pay(late.orderId, 19900))).toBe('refunded')
  await cancelHold(sql, a, (await reserveSeats(sql, a, [8])).id)
  await buy(a, 9)
  const mine = await ordersFor(sql, a)
  expect(mine.map((o) => [o.seat_nos[0], o.status, o.payments.map((p: any) => p.status)])).toEqual([
    [9, 'paid', ['applied']], [8, 'cancelled', []], [7, 'expired', ['refunded']],
  ])
  expect((await ordersFor(sql, b)).map((o) => o.seat_nos)).toEqual([[7]])
})

test('many requests at once on a first visit create one profile', async () => {
  const user = { id: randomUUID(), email: `${randomUUID()}@fest.test`, name: 'New person' }
  const all = await Promise.all(Array.from({ length: 20 }, () => profileFor(sql, user)))
  expect(new Set(all.map((p) => p.id))).toEqual(new Set([user.id]))
  expect((await sql`select 1 from profiles where id = ${user.id}`).length).toBe(1)
  await expect(profileFor(sql, { ...user, id: randomUUID() })).rejects.toMatchObject({ code: 'email_taken' })
})

test('page closed after paying: the signed Razorpay notification issues the ticket', async () => {
  Object.assign(globalThis, { __sql: sql, __fakeGateway: gw })
  vi.stubEnv('PAYMENTS', 'fake')
  vi.stubEnv('RAZORPAY_WEBHOOK_SECRET', 'hook-secret')
  const [u] = await people(1)
  const b = await hold(u, 7)
  const pay = gw.pay(b.orderId, 19900)
  const send = (id: string, secret: string) => {
    const body = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id } } } })
    const signature = createHmac('sha256', secret).update(body).digest('hex')
    return handleApi(new Request('https://t.example/api/webhooks/razorpay', { method: 'POST', body, headers: { 'x-razorpay-signature': signature } }))
  }
  expect((await send(pay.id, 'wrong-secret')).status).toBe(400)
  expect((await bookingFor(sql, u, b.id)).status).toBe('held')

  expect((await send(pay.id, 'hook-secret')).status).toBe(200)
  expect((await send(pay.id, 'hook-secret')).status).toBe(200)
  const after = await bookingFor(sql, u, b.id)
  expect(after.status).toBe('paid')
  expect(after.tickets).toHaveLength(1)
  expect(gw.payments.get(pay.id)!.refundedPaise).toBe(0)

  // The same Razorpay account may serve other sites. Their payments are ignored.
  expect((await send(gw.pay('order_of_another_site', 500).id, 'hook-secret')).status).toBe(200)
  vi.unstubAllEnvs()
})

test('four seats, one payment: four different tickets, each used once', async () => {
  const [u, org] = await people(2)
  const b = await hold(u, [11, 12, 13, 14])
  expect(b.amountPaise).toBe(4 * 19900)
  expect(await settle(sql, gw, gw.pay(b.orderId, 4 * 19900))).toBe('confirmed')
  const { tickets } = await bookingFor(sql, u, b.id)
  expect(tickets.map((t: any) => t.seat_no)).toEqual([11, 12, 13, 14])
  expect(new Set(tickets.map((t: any) => t.code)).size).toBe(4)
  expect(await checkIn(sql, org, { code: tickets[1].code })).toMatchObject({ result: 'admitted', seatNo: 12 })
  expect((await checkIn(sql, org, { code: tickets[1].code })).result).toBe('already_used')
  expect((await checkIn(sql, org, { code: tickets[2].code })).result).toBe('admitted')
  expect((await ordersFor(sql, u))[0].used).toBe(2)
})

test('paying for one seat does not buy four', async () => {
  const [u] = await people(1)
  const b = await hold(u, [1, 2, 3, 4])
  expect(await settle(sql, gw, gw.pay(b.orderId, 19900))).toBe('refunded')
  expect(await soldCount()).toBe(0)
})

test('a group gets all of its seats or none', async () => {
  const [a, b] = await people(2)
  await reserveSeats(sql, a, [3])
  await expect(reserveSeats(sql, b, [2, 3, 4])).rejects.toMatchObject({ code: 'seat_taken', message: 'Seat A3 was just taken. Pick again.' })
  expect((await seatMap(sql)).filter((s) => s.state === 'held').map((s) => s.no)).toEqual([3])
})

test('200 groups fighting over overlapping seats in any order: no deadlock, no seat twice', async () => {
  const ids = await people(200)
  const tries = await Promise.allSettled(ids.map((id, i) => {
    const s = [0, 1, 2, 3].map((k) => ((i * 7 + k * 3) % 40) + 1)
    return reserveSeats(sql, id, i % 2 ? s : s.reverse())
  }))
  for (const t of tries) if (t.status === 'rejected') expect(t.reason.code).toBe('seat_taken')
  const won = tries.flatMap((t) => (t.status === 'fulfilled' ? t.value.seatNos : []))
  expect(won.length).toBeGreaterThan(0)
  expect(new Set(won).size).toBe(won.length)
})

test('late group payment is refunded whole when one of its seats has gone', async () => {
  const [a, c] = await people(2)
  const late = await hold(a, [20, 21, 22])
  await expireHold(late.id)
  await buy(c, 21)
  const pay = gw.pay(late.orderId, 3 * 19900)
  expect(await settle(sql, gw, pay)).toBe('refunded')
  expect(gw.payments.get(pay.id)!.refundedPaise).toBe(3 * 19900)
  expect(await soldCount()).toBe(1)
})

test('four seats per person, counted over all their bookings and late payments', async () => {
  const [u] = await people(1)
  const late = await hold(u, [31, 32])
  await expireHold(late.id)
  await buy(u, 1)
  await expect(reserveSeats(sql, u, [2, 3, 4, 5])).rejects.toMatchObject({ code: 'seat_limit' })
  const more = await hold(u, [2, 3])
  expect(await settle(sql, gw, gw.pay(more.orderId, 2 * 19900))).toBe('confirmed')
  // The late payment would bring them to five.
  expect(await settle(sql, gw, gw.pay(late.orderId, 2 * 19900))).toBe('refunded')
  await buy(u, 4)
  await expect(reserveSeats(sql, u, null)).rejects.toMatchObject({ code: 'seat_limit' })
  expect(await soldCount()).toBe(4)
})

test('someone guessing a password does not lock out the real person', async () => {
  Object.assign(globalThis, { __sql: sql })
  vi.stubEnv('AUTH', 'fake')
  const post = (path: string, body: object, ip: string, origin = 'https://t.example') => handleApi(new Request(`https://t.example/api/${path}`, {
    method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', host: 't.example', 'x-real-ip': ip, origin },
  }))
  const email = `${randomUUID()}@fest.test`, password = randomUUID()
  expect((await post('signup', { email, password, name: 'Real person' }, '1.1.1.1')).status).toBe(200)
  const guesses = []
  for (let i = 0; i < 11; i++) guesses.push((await post('login', { email, password: 'wrong' }, '6.6.6.6')).status)
  expect(guesses).toEqual([...Array(10).fill(400), 429])
  expect((await post('login', { email, password }, '1.1.1.1')).status).toBe(200)
  // Requests that start on other sites, or hide where they started, are refused.
  for (const origin of ['https://evil.example', 'null']) expect((await post('login', { email, password }, '1.1.1.1', origin)).status).toBe(403)
  vi.unstubAllEnvs()
})

const request = (path: string, body?: unknown, cookie = '') => handleApi(new Request(`https://t.example/api/${path}`, {
  method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined, headers: { 'content-type': 'application/json', host: 't.example', cookie },
}))
async function account() {
  Object.assign(globalThis, { __sql: sql, __fakeGateway: gw })
  vi.stubEnv('AUTH', 'fake'); vi.stubEnv('PAYMENTS', 'fake')
  const email = `${randomUUID()}@fest.test`
  const res = await request('signup', { email, password: randomUUID(), name: 'Someone', role: 'organiser' })
  return { email, cookie: res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ') }
}

test('only organisers can use the organiser desk', async () => {
  const { email, cookie } = await account()
  const actions: [string, object?][] = [['organiser'], ['organiser/scan', { code: 'x' }], ['organiser/admit', { ticketId: randomUUID() }],
    ['organiser/undo', { ticketId: randomUUID() }], ['organiser/check-payments', {}]]
  for (const [path, body] of actions) {
    expect((await request(path, body)).status).toBe(401)
    expect((await request(path, body, cookie)).status).toBe(403)
  }
  await sql`update profiles set role = 'organiser' where email = ${email}`
  expect((await request('organiser', undefined, cookie)).status).toBe(200)
  vi.unstubAllEnvs()
})

test('a payment for one booking cannot unlock another, and bad requests are refused', async () => {
  const { cookie } = await account()
  const post = async (path: string, body: object) => { const r = await request(path, body, cookie); return { status: r.status, ...(await r.json()) } }
  for (const seats of [[], [1, 1], [1, 2, 3, 4, 5], [0], [101], ['1'], 'x']) expect((await post('bookings', { seats })).status).toBe(400)
  const cheap = await post('bookings', { seats: [1] })
  const order = await post(`bookings/${cheap.id}/order`, {})
  const paid = gw.pay(order.orderId, 19900)
  expect((await post(`bookings/${cheap.id}/paid`, { paymentId: paid.id, signature: 'made-up' })).status).toBe(400)
  expect((await post(`bookings/${cheap.id}/paid`, { paymentId: paid.id, signature: paid.signature })).result).toBe('confirmed')
  const big = await post('bookings', { seats: [2, 3, 4] })
  await post(`bookings/${big.id}/order`, {})
  expect((await post(`bookings/${big.id}/paid`, { paymentId: paid.id, signature: paid.signature })).status).toBe(400)
  expect(await soldCount()).toBe(1)
  expect((await request(`bookings/${'-'.repeat(36)}`, undefined, cookie)).status).toBe(404)
  vi.unstubAllEnvs()
})

test('practice login, practice payments and live keys are refused in production', () => {
  vi.stubEnv('NODE_ENV', 'production'); vi.stubEnv('AUTH', 'fake'); vi.stubEnv('PAYMENTS', 'fake')
  expect(() => auth()).toThrow('not allowed in production')
  expect(() => gateway()).toThrow('not allowed in production')
  vi.stubEnv('PAYMENTS', 'razorpay'); vi.stubEnv('RAZORPAY_KEY_ID', 'rzp_live_x'); vi.stubEnv('RAZORPAY_KEY_SECRET', 'x')
  expect(() => gateway()).toThrow('Only Razorpay Test Mode')
  vi.unstubAllEnvs()
})

test('releasing from an old tab after time ran out does not spoil a late payment', async () => {
  const [u] = await people(1)
  const b = await hold(u, 5)
  await expireHold(b.id)
  await expect(cancelHold(sql, u, b.id)).rejects.toMatchObject({ code: 'not_held' })
  expect(await settle(sql, gw, gw.pay(b.orderId, 19900))).toBe('confirmed')
})

test('the payment check finds a second payment nobody reported and refunds it', async () => {
  const [u] = await people(1)
  const b = await hold(u, 5)
  await settle(sql, gw, gw.pay(b.orderId, 19900))
  const extra = gw.pay(b.orderId, 19900)
  expect(await checkEverything(sql, gw)).toEqual({ checked: 1, recovered: 1, refundsLeft: 0, failed: 0 })
  expect(gw.payments.get(extra.id)!.refundedPaise).toBe(19900)
  expect(await checkEverything(sql, gw)).toMatchObject({ recovered: 0 })
})

test('browser and webhook capturing the same payment at once both succeed', async () => {
  const [u] = await people(1)
  const b = await hold(u, 5)
  const pay = gw.pay(b.orderId, 19900, 'authorized')
  // Like Razorpay, refuse to capture a payment twice.
  gw.capture = async (id) => {
    const p = await gw.getPayment(id)
    if (p.status === 'captured') throw new Error('already captured')
    p.status = 'captured'
    return p
  }
  expect(await Promise.all([settle(sql, gw, pay), settle(sql, gw, pay)])).toEqual(['confirmed', 'confirmed'])
})
