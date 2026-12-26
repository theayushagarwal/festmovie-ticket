import { applyPayment, bookingFor, type PaymentResult } from './booking.ts'
import type { Sql } from './db.ts'
import { AppError } from './errors.ts'
import type { Gateway, GatewayPayment } from './gateway.ts'

/** Get (or create once) the Razorpay order for a held booking. */
export async function orderFor(sql: Sql, gw: Gateway, userId: string, bookingId: string) {
  const b = await bookingFor(sql, userId, bookingId)
  if (b.status !== 'held') throw new AppError(409, 'not_held', 'Your hold on these seats has ended.')
  let orderId: string = b.razorpay_order_id
  if (!orderId) {
    // The amount comes from our database. The browser never sends a price.
    const created = await gw.createOrder(b.amount_paise, b.id)
    // If two tabs race, the first order wins and both tabs use it.
    const [row] = await sql`
      update bookings set razorpay_order_id = coalesce(razorpay_order_id, ${created})
      where id = ${b.id} returning razorpay_order_id`
    orderId = row.razorpay_order_id
  }
  return { orderId, amountPaise: b.amount_paise as number, keyId: gw.keyId, secondsLeft: b.seconds_left as number }
}

/** Give back money that did not buy a seat. Safe to call again after a failure. */
export async function sendRefund(sql: Sql, gw: Gateway, paymentId: string) {
  // The row lock stops two callers refunding the same payment at once.
  await sql.begin(async (tx) => {
    const [p] = await tx`select amount_paise, status from payments where razorpay_payment_id = ${paymentId} for update`
    if (p?.status !== 'refund_due') return
    // An earlier attempt may have reached Razorpay before we could record it.
    const remote = await gw.getPayment(paymentId)
    const owed = p.amount_paise - remote.refundedPaise
    if (owed > 0) await gw.refund(paymentId, owed)
    await tx`update payments set status = 'refunded', refunded_at = now() where razorpay_payment_id = ${paymentId}`
  })
}

/** Act on a payment as Razorpay reports it, not as the browser reports it. */
export async function settle(sql: Sql, gw: Gateway, payment: GatewayPayment): Promise<PaymentResult | 'pending'> {
  let p = payment
  if (p.status === 'authorized') {
    // The browser and the webhook may both try to capture. The slower one gets
    // an error, so look again before treating it as a real failure.
    try { p = await gw.capture(p.id, p.amountPaise) } catch (e) {
      p = await gw.getPayment(p.id)
      if (p.status !== 'captured') throw e
    }
  }
  if (p.status !== 'captured') return 'pending'
  const result = await applyPayment(sql, { paymentId: p.id, orderId: p.orderId, amountPaise: p.amountPaise })
  if (result !== 'refund_due') return result
  try {
    await sendRefund(sql, gw, p.id)
    return 'refunded'
  } catch (e) {
    console.error('Refund failed, it stays on the organiser dashboard', p.id, e)
    return 'refund_due'
  }
}

/** Ask Razorpay about an order, for when neither the browser nor the webhook told us. */
export async function checkOrder(sql: Sql, gw: Gateway, orderId: string) {
  let result: PaymentResult | 'pending' = 'pending'
  for (const p of await gw.orderPayments(orderId)) {
    const r = await settle(sql, gw, p)
    if (result !== 'confirmed' && r !== 'pending') result = r
  }
  return result
}

/** Organiser button: find payments we missed, and retry refunds that failed. */
export async function checkEverything(sql: Sql, gw: Gateway) {
  // Paid bookings are included, because someone may have paid twice.
  const orders = await sql`
    select razorpay_order_id as id from bookings
    where razorpay_order_id is not null and created_at > now() - interval '2 days'
    order by created_at desc limit 200`
  const payments = async () => (await sql`select count(*)::int as n from payments`)[0].n as number
  const before = await payments()
  let failed = 0
  // A few at a time: quick enough for a web request, gentle on Razorpay.
  const each = async (ids: string[], work: (id: string) => Promise<unknown>) => {
    for (let i = 0; i < ids.length; i += 5)
      for (const r of await Promise.allSettled(ids.slice(i, i + 5).map(work))) if (r.status === 'rejected') failed++
  }
  await each(orders.map((o) => o.id), (id) => checkOrder(sql, gw, id))
  const recovered = (await payments()) - before
  const owed = await sql`select razorpay_payment_id as id from payments where status = 'refund_due' limit 100`
  await each(owed.map((o) => o.id), (id) => sendRefund(sql, gw, id))
  const [left] = await sql`select count(*)::int as n from payments where status = 'refund_due'`
  return { checked: orders.length, recovered, refundsLeft: left.n as number, failed }
}
