import { createFileRoute, Link } from '@tanstack/react-router'
import { useCallback, useState } from 'react'
import { api, clock, message, rupees, useMe, usePoll } from '../lib/client'
import { EVENT, seatLabel, seatsTitle } from '../lib/event'

export const Route = createFileRoute('/orders')({
  component: Orders,
  head: () => ({ meta: [{ title: `My orders, ${EVENT.name}` }] }),
})

type Order = {
  id: string; seat_nos: number[]; amount_paise: number; created_at: string; used: number
  status: 'held' | 'paid' | 'cancelled' | 'expired'
  payments: { id: string; amount: number; status: 'applied' | 'refund_due' | 'refunded' }[]
}

const day = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })

function outcome(o: Order): [title: string, detail: string] {
  const refunds = o.payments.filter((p) => p.status !== 'applied')
  const back = refunds.length === 0 ? ''
    : refunds.some((p) => p.status === 'refund_due') ? 'We owe you a refund. It has not gone through yet, and the organisers can see it.'
    : `${rupees(refunds.reduce((sum, p) => sum + p.amount, 0))} refunded in full. Banks usually take 5 to 7 working days.`
  if (o.status === 'paid') return [o.used === o.seat_nos.length ? 'Used' : 'Booked', [o.used > 0 && o.used < o.seat_nos.length && `${o.used} of ${o.seat_nos.length} tickets used.`, back && `Extra payment: ${back}`].filter(Boolean).join(' ')]
  if (o.status === 'held') return ['Waiting for payment', 'Pay before the time runs out to keep your seats.']
  if (back) return [refunds.some((p) => p.status === 'refund_due') ? 'Refund on its way' : 'Refunded', back]
  return [o.status === 'expired' ? 'Time ran out' : 'Released', 'You were not charged.']
}

function Orders() {
  const { me, ready } = useMe()
  const [orders, setOrders] = useState<Order[] | null>(null)
  const [error, setError] = useState('')
  usePoll(useCallback(async () => {
    if (!me) return
    try { setOrders((await api<{ orders: Order[] }>('orders')).orders); setError('') } catch (e) { setError(message(e)) }
  }, [me]), 10_000)

  if (ready && !me) return <div className="py-12"><h1>Log in to see your orders</h1><Link to="/login" className="btn mt-6">Log in</Link></div>
  return (
    <div className="mx-auto max-w-3xl py-8 lg:py-14">
      <h1>My orders</h1>
      {error && <p role="alert" className="problem mt-6">{error}</p>}
      {!orders ? !error && <p role="status" className="mt-6">Loading your orders</p> : orders.length === 0 ? (
        <div className="mt-6">
          <p className="text-lg">You have not booked any seats for {EVENT.name} yet.</p>
          <Link to="/seats" className="btn mt-6">Choose your seats</Link>
        </div>
      ) : (
        <ul className="mt-8 border-b border-line">
          {orders.map((o) => {
            const [title, detail] = outcome(o)
            const live = o.status === 'paid' || o.status === 'held'
            return (
              <li key={o.id} className="grid grid-cols-[4rem_1fr] gap-x-5 gap-y-4 border-t border-line py-6 sm:grid-cols-[4rem_1fr_auto] sm:items-start">
                <p className={`grid h-15 place-items-center rounded-[32%_32%_16%_16%] text-xl font-bold ${live ? 'bg-lamp shadow-[inset_0_-0.25rem_0_#b97b0e]' : 'bg-mist text-soft shadow-[inset_0_-0.25rem_0_var(--color-line)]'}`}>
                  {o.seat_nos.length === 1 ? seatLabel(o.seat_nos[0]) : <><span aria-hidden="true">×{o.seat_nos.length}</span><span className="sr-only">{o.seat_nos.length} seats</span></>}</p>
                <div className="min-w-0">
                  <h2>{title}</h2>
                  <p className="font-semibold">{seatsTitle(o.seat_nos)}</p>
                  <p className="text-soft">{rupees(o.amount_paise)}, reserved {day(o.created_at)} at {clock(o.created_at)}</p>
                  {detail && <p className="mt-2">{detail}</p>}
                  {o.payments.map((p) => <p key={p.id} className="mt-2 text-[0.9375rem] break-all text-soft">Payment ID {p.id}{o.payments.length > 1 && `, ${{ applied: 'used for this booking', refunded: 'refunded', refund_due: 'refund not sent yet' }[p.status]}`}</p>)}
                </div>
                <Link to="/booking/$id" params={{ id: o.id }} className={`btn col-start-2 justify-self-start sm:col-start-auto ${live ? '' : 'btn-quiet'}`}>
                  {o.status === 'paid' ? o.seat_nos.length === 1 ? 'Show ticket' : 'Show tickets' : o.status === 'held' ? `Pay ${rupees(o.amount_paise)}` : 'Details'}</Link>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
