import type { Sql } from './db.ts'
import { AppError } from './errors.ts'

export type GateResult = { result: 'admitted' | 'already_used' | 'invalid'; name?: string; seatNo?: number; at?: string }

/** Admit a ticket once, by QR code or by ticket id from the attendee list. */
export async function checkIn(sql: Sql, organiserId: string, by: { code: string } | { ticketId: string }): Promise<GateResult> {
  return sql.begin(async (tx) => {
    const match = 'code' in by ? tx`t.code = ${by.code}` : tx`t.id = ${by.ticketId}`
    // One statement both checks and marks the ticket, so two gates scanning the
    // same QR at the same moment cannot both let someone in.
    const [admitted] = await tx`
      update tickets t set checked_in_at = now(), checked_in_by = ${organiserId}
      where ${match} and t.checked_in_at is null returning t.id`
    const [t] = await tx`
      select t.id, t.checked_in_at, t.seat_no, p.name
      from tickets t join bookings b on b.id = t.booking_id join profiles p on p.id = b.user_id where ${match}`
    const result = !t ? 'invalid' : admitted ? 'admitted' : 'already_used'
    await tx`insert into gate_log (ticket_id, organiser_id, result) values (${t?.id ?? null}, ${organiserId}, ${result})`
    return t ? { result, name: t.name, seatNo: t.seat_no, at: t.checked_in_at } : { result }
  })
}

/** Reverse a mistaken scan, so nobody is turned away because of staff error. */
export async function undoCheckIn(sql: Sql, organiserId: string, ticketId: string) {
  await sql.begin(async (tx) => {
    const done = await tx`
      update tickets set checked_in_at = null, checked_in_by = null
      where id = ${ticketId} and checked_in_at is not null returning id`
    if (!done.length) throw new AppError(409, 'not_checked_in', 'That ticket is not checked in.')
    await tx`insert into gate_log (ticket_id, organiser_id, result) values (${ticketId}, ${organiserId}, 'undone')`
  })
}

export async function dashboard(sql: Sql) {
  const [[totals], attendees, payments] = await Promise.all([
    sql`select
      (select count(*) from seats where sold)::int as sold,
      (select count(*) from seats where not sold and held_until > now())::int as held,
      (select count(*) from tickets where checked_in_at is not null)::int as checked_in,
      (select coalesce(sum(amount_paise), 0) from payments where status = 'applied')::int as revenue_paise,
      (select count(*) from payments where status = 'refund_due')::int as refunds_due`,
    sql`select t.id as ticket_id, p.name, p.email, t.seat_no, t.checked_in_at
      from tickets t join bookings b on b.id = t.booking_id join profiles p on p.id = b.user_id order by t.seat_no`,
    sql`select y.razorpay_payment_id as id, y.amount_paise, y.status, y.reason, y.created_at, b.seat_nos, p.name
      from payments y join bookings b on b.id = y.booking_id join profiles p on p.id = b.user_id
      order by y.created_at desc limit 300`,
  ])
  return { totals, attendees, payments }
}
