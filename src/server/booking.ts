import { randomBytes } from 'node:crypto'
import { EVENT, seatsTitle } from '../lib/event.ts'
import type { Sql, Tx } from './db.ts'
import { AppError } from './errors.ts'

// Every transaction takes its locks in the same order: person, then seats from
// the lowest number up, then booking. Two transactions can therefore never wait on each other in a circle.

const lockUser = (tx: Tx, userId: string) => tx`select id from profiles where id = ${userId} for update`

export async function seatMap(sql: Sql) {
  const rows = await sql<{ seat_no: number; state: 'free' | 'held' | 'sold' }[]>`
    select seat_no,
      case when sold then 'sold' when held_until > now() then 'held' else 'free' end as state
    from seats order by seat_no`
  return rows.map((r) => ({ no: r.seat_no, state: r.state }))
}

const seatsOwned = async (tx: Tx, userId: string) => {
  const [r] = await tx`select coalesce(sum(cardinality(seat_nos)), 0)::int as n from bookings where user_id = ${userId} and status = 'paid'`
  return r.n as number
}

/** Hold the chosen seats for five minutes, all of them or none. Pass null for any one free seat. */
export async function reserveSeats(sql: Sql, userId: string, wanted: number[] | null) {
  return sql.begin(async (tx) => {
    await lockUser(tx, userId)
    const [active] = await tx`
      select 1 from bookings where user_id = ${userId} and status = 'held' and expires_at > now()`
    if (active) throw new AppError(409, 'has_booking', 'You are already holding seats. Pay for them or release them first.')

    const left = EVENT.maxSeats - (await seatsOwned(tx, userId))
    if ((wanted?.length ?? 1) > left) throw new AppError(409, 'seat_limit', left > 0
      ? `Each person can book ${EVENT.maxSeats} seats. You can book ${left} more.`
      : `You already have ${EVENT.maxSeats} tickets, which is the most one person can book.`)

    // Stops one person from holding and releasing seats over and over.
    const [recent] = await tx`
      select count(*)::int as n from bookings where user_id = ${userId} and created_at > now() - interval '1 hour'`
    if (recent.n >= 12) throw new AppError(429, 'slow_down', 'You have held too many seats in the last hour. Try again later.')

    // For "any seat", skip locked steps over seats other people are taking right
    // now, so a rush of buyers does not queue up behind a single row.
    const rows = wanted === null
      ? await tx`
          select seat_no from seats
          where not sold and (held_until is null or held_until <= now())
          order by seat_no limit 1 for update skip locked`
      : await tx`
          select seat_no from seats
          where seat_no = any(${wanted}) and not sold and (held_until is null or held_until <= now())
          order by seat_no for update`
    const seatNos = rows.map((r) => r.seat_no as number)
    if (wanted === null && !seatNos.length)
      throw new AppError(409, 'seat_taken', 'No seats are free right now. Held seats come back if they are not paid for in 5 minutes.')
    const gone = wanted?.filter((n) => !seatNos.includes(n)) ?? []
    if (gone.length)
      throw new AppError(409, 'seat_taken', `${seatsTitle(gone)} ${gone.length === 1 ? 'was' : 'were'} just taken. Pick again.`)

    const [booking] = await tx`
      insert into bookings (user_id, seat_nos, amount_paise, expires_at)
      values (${userId}, ${seatNos}, ${EVENT.pricePaise * seatNos.length}, now() + make_interval(mins => ${EVENT.holdMinutes}))
      returning id, expires_at`
    await tx`
      update seats set booking_id = ${booking.id}, held_until = ${booking.expires_at}
      where seat_no = any(${seatNos})`
    return { id: booking.id as string, seatNos }
  })
}

export async function cancelHold(sql: Sql, userId: string, bookingId: string) {
  await sql.begin(async (tx) => {
    await lockUser(tx, userId)
    const [b] = await tx`select seat_nos from bookings where id = ${bookingId} and user_id = ${userId}`
    if (!b) throw new AppError(404, 'not_found', 'That booking does not exist.')
    await tx`select 1 from seats where seat_no = any(${b.seat_nos}) order by seat_no for update`
    const done = await tx`update bookings set status = 'cancelled' where id = ${bookingId} and status = 'held' and expires_at > now() returning id`
    if (!done.length) throw new AppError(409, 'not_held', 'This booking can no longer be released.')
    await tx`update seats set booking_id = null, held_until = null where booking_id = ${bookingId} and not sold`
  })
}

export type PaymentResult = 'confirmed' | 'refund_due' | 'refunded'

/**
 * Record a payment that Razorpay says was captured, and decide what it buys.
 * Called by the browser's return, by the webhook and by "check payment", in any
 * order and any number of times. The first call decides; later calls repeat the
 * same answer.
 */
export async function applyPayment(
  sql: Sql,
  p: { paymentId: string; orderId: string; amountPaise: number },
): Promise<PaymentResult> {
  const [found] = await sql`select id, user_id, seat_nos from bookings where razorpay_order_id = ${p.orderId}`
  if (!found) throw new AppError(404, 'unknown_order', 'That payment does not belong to any booking.')

  return sql.begin(async (tx) => {
    await lockUser(tx, found.user_id)
    const seats = await tx`
      select seat_no, booking_id, sold, (held_until is null or held_until <= now()) as lapsed
      from seats where seat_no = any(${found.seat_nos}) order by seat_no for update`
    const [booking] = await tx`select status, amount_paise from bookings where id = ${found.id} for update`

    const [seen] = await tx`select status from payments where razorpay_payment_id = ${p.paymentId}`
    if (seen) return seen.status === 'applied' ? 'confirmed' : (seen.status as PaymentResult)

    // A late payment still gets its seats if nobody else has taken any of them.
    const seatsAreOurs = seats.every((s) => !s.sold && (s.booking_id === found.id || s.lapsed))

    const reason =
      p.amountPaise !== booking.amount_paise ? 'Wrong amount paid'
      : booking.status === 'paid' ? 'Paid twice for the same booking'
      : booking.status === 'cancelled' ? 'Paid after the seats were released'
      : (await seatsOwned(tx, found.user_id)) + seats.length > EVENT.maxSeats ? 'Already has the most tickets allowed'
      : !seatsAreOurs ? 'Paid after the hold ended and a seat was taken'
      : null

    await tx`
      insert into payments (razorpay_payment_id, booking_id, amount_paise, status, reason)
      values (${p.paymentId}, ${found.id}, ${p.amountPaise}, ${reason ? 'refund_due' : 'applied'}, ${reason})`
    if (reason) return 'refund_due'

    await tx`update bookings set status = 'paid' where id = ${found.id}`
    await tx`update seats set booking_id = ${found.id}, held_until = null, sold = true where seat_no = any(${found.seat_nos})`
    // 128 random bits: a ticket code cannot be guessed or worked out from a seat.
    await tx`insert into tickets ${tx(seats.map((s) => ({
      booking_id: found.id, seat_no: s.seat_no, code: randomBytes(16).toString('base64url'),
    })))}`
    return 'confirmed'
  })
}

export async function bookingFor(sql: Sql, userId: string, bookingId: string) {
  const [b] = await sql`
    select b.id, b.seat_nos, b.amount_paise, b.expires_at, b.razorpay_order_id,
      case when b.status = 'held' and b.expires_at <= now() then 'expired' else b.status end as status,
      greatest(0, ceil(extract(epoch from b.expires_at - now())))::int as seconds_left,
      coalesce((select json_agg(json_build_object('seat_no', t.seat_no, 'code', t.code, 'checked_in_at', t.checked_in_at)
        order by t.seat_no) from tickets t where t.booking_id = b.id), '[]') as tickets,
      (select json_build_object('status', p.status, 'reason', p.reason) from payments p
        where p.booking_id = b.id and p.status <> 'applied' order by p.created_at desc limit 1) as refund
    from bookings b where b.id = ${bookingId} and b.user_id = ${userId}`
  if (!b) throw new AppError(404, 'not_found', 'That booking does not exist.')
  return b
}

/** Everything one person has booked, newest first, with what happened to each payment. */
export async function ordersFor(sql: Sql, userId: string) {
  return sql`
    select b.id, b.seat_nos, b.amount_paise, b.created_at,
      case when b.status = 'held' and b.expires_at <= now() then 'expired' else b.status end as status,
      (select count(*)::int from tickets t where t.booking_id = b.id and t.checked_in_at is not null) as used,
      coalesce((select json_agg(json_build_object('id', p.razorpay_payment_id, 'amount', p.amount_paise, 'status', p.status)
        order by p.created_at) from payments p where p.booking_id = b.id), '[]') as payments
    from bookings b where b.user_id = ${userId} order by b.created_at desc limit 100`
}

export type Mine = { hold: { id: string; seats: number[]; secondsLeft: number } | null; owned: number[] }

/** What the site shows a signed-in person: seats waiting for payment, and seats they have tickets for. */
export async function seatsOf(sql: Sql, userId: string): Promise<Mine> {
  const rows = await sql`
    select id, seat_nos, status, greatest(0, ceil(extract(epoch from expires_at - now())))::int as seconds_left
    from bookings where user_id = ${userId}
      and (status = 'paid' or (status = 'held' and expires_at > now())) order by created_at`
  const hold = rows.find((r) => r.status === 'held')
  return {
    hold: hold ? { id: hold.id, seats: hold.seat_nos, secondsLeft: hold.seconds_left } : null,
    owned: rows.filter((r) => r.status === 'paid').flatMap((r) => r.seat_nos),
  }
}
