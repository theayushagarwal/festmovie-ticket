import { createFileRoute, Link } from '@tanstack/react-router'
import { useCallback, useState } from 'react'
import { Scanner } from '../components/Scanner'
import { api, clock, message, rupees, useMe, usePoll } from '../lib/client'
import { EVENT, seatLabel, seatList } from '../lib/event'

export const Route = createFileRoute('/organiser')({
  component: Organiser,
  head: () => ({ meta: [{ title: `Organiser desk, ${EVENT.name}` }] }),
})

type Data = {
  totals: { sold: number; held: number; checked_in: number; revenue_paise: number; refunds_due: number }
  attendees: { ticket_id: string; name: string; email: string; seat_no: number; checked_in_at: string | null }[]
  payments: { id: string; amount_paise: number; status: 'applied' | 'refund_due' | 'refunded'; reason: string | null; created_at: string; seat_nos: number[]; name: string }[]
}
type Scan = { result: 'admitted' | 'already_used' | 'invalid'; name?: string; seatNo?: number; at?: string }

function Organiser() {
  const { me, ready } = useMe()
  if (!ready) return <p className="py-10">Loading</p>
  if (me?.role !== 'organiser') return (
    <div className="py-10">
      <h1>This page is for organisers</h1>
      <p className="mt-4">{me ? 'Your account does not have organiser access.' : 'Log in with an organiser account.'}</p>
      {!me && <Link to="/login" className="btn mt-6">Log in</Link>}
    </div>
  )
  return <Desk />
}

function Desk() {
  const [d, setD] = useState<Data | null>(null)
  const [scan, setScan] = useState<Scan | null>(null)
  const [camera, setCamera] = useState(false)
  const [find, setFind] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [offline, setOffline] = useState(false)
  const load = useCallback(async () => {
    try { setD(await api<Data>('organiser')); setOffline(false) } catch { setOffline(true) }
  }, [])
  usePoll(load, 5000)

  const act = async (fn: () => Promise<void>) => {
    setBusy(true); setNote('')
    try { await fn(); await load() } catch (e) { setNote(message(e)) } finally { setBusy(false) }
  }
  // One scan at a time, so a slow answer cannot replace a newer one.
  const onCode = (code: string) => {
    if (busy) return false
    void act(async () => { setScan(null); setScan(await api<Scan>('organiser/scan', { code })) })
  }
  const checkPayments = () => act(async () => {
    const r = await api('organiser/check-payments', {})
    setNote([`Checked ${r.checked} bookings.`, r.recovered ? `Found ${r.recovered} missed ${r.recovered === 1 ? 'payment' : 'payments'}.` : 'No missed payments.',
      r.refundsLeft && `${r.refundsLeft} ${r.refundsLeft === 1 ? 'refund' : 'refunds'} still not sent.`, r.failed && 'Razorpay did not answer everything, so try again.'].filter(Boolean).join(' '))
  })

  if (!d) return <p className="py-10" role="status">{offline ? 'We cannot reach the server. Trying again by itself.' : 'Loading'}</p>
  const t = d.totals
  const q = find.trim().toLowerCase()
  const people = d.attendees.filter((a) => !q || a.name.toLowerCase().includes(q) || a.email.includes(q) || seatLabel(a.seat_no).toLowerCase() === q)

  return (
    <div className="py-8">
      <h1>Organiser desk</h1>
      <Capacity t={t} />
      <p className="mt-4">{rupees(t.revenue_paise)} collected.{t.refunds_due > 0 && <b className="text-alert"> {t.refunds_due} {t.refunds_due === 1 ? 'refund still has' : 'refunds still have'} to be sent. Press “Check with Razorpay” to try again.</b>}</p>
      {offline && <p role="alert" className="problem sticky top-20 z-10 mt-5">No connection, so this list may be old. Do not let people in on a scan that shows no answer.</p>}
      {note && <p role="status" className="sticky top-20 z-10 mt-5 rounded-lg bg-mist px-4 py-3 font-semibold">{note}</p>}

      <div className="mt-8 grid items-start gap-10 lg:grid-cols-[20rem_1fr]">
        <section>
          <h2 className="mb-4">Gate</h2>
          {camera ? <><Scanner onCode={onCode} /><button className="btn btn-quiet mt-3 w-full" onClick={() => setCamera(false)}>Stop camera</button></> : <button className="btn w-full" onClick={() => setCamera(true)}>Start scanning</button>}
          <div aria-live="assertive">{scan && (
            <div className={`mt-4 rounded-2xl p-5 text-white ${scan.result === 'admitted' ? 'bg-leaf' : 'bg-alert'}`}>
              <p className="text-3xl font-bold tracking-tight">{{ admitted: 'Let them in', already_used: 'Already used', invalid: 'Not a ticket' }[scan.result]}</p>
              {scan.name && <p className="mt-1 text-xl font-bold">Seat {seatLabel(scan.seatNo!)}, booked by {scan.name}</p>}
              {scan.result === 'already_used' && <p>Someone came in with it at {clock(scan.at!)}. Ask for the person who booked and check their ID.</p>}
              {scan.result === 'invalid' && <p>Look them up by name in the list.</p>}
            </div>)}
          </div>
        </section>

        <section className="min-w-0">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2>Attendees</h2>
            <input className="field sm:!w-72" type="search" placeholder="Name, email or seat" aria-label="Find an attendee" value={find} onChange={(e) => setFind(e.target.value)} />
          </div>
          <Table label="Attendees" head={['Seat', 'Booked by', 'Entry', 'Email']} empty={q ? 'Nobody matches that search.' : 'No tickets sold yet.'}>
            {people.map((a) => (
              <tr key={a.ticket_id}>
                <td>{seatLabel(a.seat_no)}</td><td className="font-bold">{a.name}</td>
                <td>{a.checked_in_at
                  ? <>In at {clock(a.checked_in_at)} <button className="link min-h-11 px-1" aria-label={`Undo check-in for seat ${seatLabel(a.seat_no)}`} disabled={busy} onClick={() => act(async () => { await api('organiser/undo', { ticketId: a.ticket_id }); setScan(null) })}>Undo</button></>
                  : <button className="link min-h-11 pr-2 whitespace-nowrap" aria-label={`Check in seat ${seatLabel(a.seat_no)}`} disabled={busy} onClick={() => act(async () => setScan(await api<Scan>('organiser/admit', { ticketId: a.ticket_id })))}>Check in</button>}</td>
                <td>{a.email}</td>
              </tr>
            ))}
          </Table>

          <div className="mt-12 mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2>Payments</h2>
            <button className="btn btn-quiet" disabled={busy} onClick={checkPayments}>Check with Razorpay</button>
          </div>
          <Table label="Payments" head={['Time', 'Name', 'Seats', 'Amount', 'Result', 'Payment ID']} empty="No payments yet.">
            {d.payments.map((p) => (
              <tr key={p.id}>
                <td className="whitespace-nowrap">{new Date(p.created_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}, {clock(p.created_at)}</td><td className="font-bold">{p.name}</td><td>{seatList(p.seat_nos)}</td><td>{rupees(p.amount_paise)}</td>
                <td>{p.status === 'applied' ? 'Ticket issued' : `${p.status === 'refunded' ? 'Refunded' : 'Refund not sent yet'}: ${p.reason?.toLowerCase()}`}</td>
                <td className="break-all">{p.id}</td>
              </tr>
            ))}
          </Table>
        </section>
      </div>
    </div>
  )
}

/** All 100 seats as one bar, so the state of the room is visible at a glance. */
function Capacity({ t }: { t: Data['totals'] }) {
  const parts = [
    ['Inside', t.checked_in, 'bg-leaf'], ['Sold, not here yet', t.sold - t.checked_in, 'bg-signal'],
    ['On hold', t.held, 'bg-lamp'], ['Free', EVENT.capacity - t.sold - t.held, 'bg-line'],
  ] as const
  return (
    <div className="mt-6">
      <div className="flex h-5 gap-0.5 overflow-hidden rounded-md" aria-hidden="true">
        {parts.map(([label, n, color]) => n > 0 && <div key={label} className={color} style={{ flex: n }} />)}
      </div>
      <dl className="mt-3 flex flex-wrap gap-x-8 gap-y-2">
        {parts.map(([label, n, color]) => (
          <div key={label} className="flex items-center gap-2">
            <span className={`size-3 rounded-sm ${color}`} aria-hidden="true" /><dt>{label}</dt><dd className="font-bold tabular-nums">{n}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

function Table({ label, head, empty, children }: { label: string; head: string[]; empty: string; children: React.ReactNode[] }) {
  if (!children.length) return <p className="rounded-2xl bg-mist p-5">{empty}</p>
  return (
    <div className="max-h-[28rem] overflow-auto rounded-2xl border border-line" role="region" aria-label={label} tabIndex={0}>
      <table className="w-full text-left text-base [&_td]:px-4 [&_td]:py-2.5 [&_th]:px-4 [&_th]:py-3">
        <thead className="sticky top-0 bg-mist"><tr>{head.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
        <tbody className="[&_tr]:border-t [&_tr]:border-line">{children}</tbody>
      </table>
    </div>
  )
}
