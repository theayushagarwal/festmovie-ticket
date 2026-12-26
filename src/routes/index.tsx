import { createFileRoute, Link } from '@tanstack/react-router'
import { useCallback, useState } from 'react'
import { Hall } from '../components/Hall'
import type { Seat } from '../components/SeatMap'
import { api, rupees, useMe, usePoll } from '../lib/client'
import { EVENT } from '../lib/event'

export const Route = createFileRoute('/')({ component: Home })

const price = rupees(EVENT.pricePaise)

const QUESTIONS = [
  ['Can I book for my friends?', `Yes. Pick up to ${EVENT.maxSeats} seats and pay once. You get a separate QR code for each seat, so you can send your friends theirs.`],
  ['What if my payment fails?', `Your seats stay held until the ${EVENT.holdMinutes} minutes are over, so you can try again.`],
  ['What if I pay but do not get a ticket?', 'Open the booking in My orders and press “Check my payment”. If a seat was already gone, you get a full refund.'],
  ['Can someone else use my QR code?', 'Each code lets one person in, once. Only send it to the friend it is for, because whoever arrives first with it gets in.'],
  ['What if my phone dies?', 'Come to the gate with your ID. The organisers can find you by name.'],
  ['Can I cancel my ticket?', 'You can release your seats before you pay. After you pay, tickets cannot be cancelled on this site.'],
]

function Home() {
  const { hold, owned } = useMe()
  const [seats, setSeats] = useState<Seat[] | null>(null)
  usePoll(useCallback(async () => setSeats((await api<{ seats: Seat[] }>('seats')).seats), []), 8000)
  const free = seats?.filter((s) => s.state === 'free').length

  const action = hold
    ? <Link to="/booking/$id" params={{ id: hold.id }} className="btn btn-lamp">Finish paying for {hold.seats.length === 1 ? 'your seat' : `${hold.seats.length} seats`}</Link>
    : owned.length
      ? <Link to="/orders" className="btn btn-lamp">Show my {owned.length === 1 ? 'ticket' : 'tickets'}</Link>
      : <Link to="/seats" className="btn btn-lamp">Choose your seats</Link>

  return (
    <>
      <section className="full-width [--band:var(--color-hall)] [overflow-y:clip] bg-hall text-white">
        <div className="grid items-end gap-x-6 lg:grid-cols-[25rem_1fr]">
          <div className="pt-12 pb-8 lg:self-center lg:py-20">
            <h1 className="title">{EVENT.name}</h1>
            <p className="mt-6 text-xl leading-snug font-semibold">{EVENT.date}, {EVENT.starts}<br />{EVENT.venue}</p>
            <div className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-3">
              {action}
              <p className="text-chair">{price} a seat</p>
            </div>
          </div>
          <div className="-mx-5 lg:-mr-24 lg:ml-0">
            <Hall seats={seats} />
          </div>
        </div>
      </section>
      <p className="full-width [--band:var(--color-lamp)] bg-lamp py-3.5 text-center font-semibold">
        {free === undefined ? `${EVENT.capacity} seats in the hall` : free > 0
          ? `${free} of ${EVENT.capacity} seats are free. The hall above fills up as people book.`
          : 'Every seat is taken right now. Seats on hold can come back.'}
      </p>

      <section className="grid gap-x-16 gap-y-8 py-16 lg:grid-cols-[22rem_1fr] lg:py-24">
        <h2 className="section-title">The evening</h2>
        <dl className="grid gap-x-10 gap-y-8 sm:grid-cols-3">
          {[[EVENT.gates, 'Gates open', 'Have your QR code and ID ready.'], [EVENT.starts, 'Show starts', 'Be in your seat by now.'], [EVENT.ends, 'Show ends', 'Everyone leaves by the main doors.']].map(([time, what, more]) => (
            <div key={what} className="border-t-4 border-signal pt-4">
              <dt className="font-semibold">{what}</dt>
              <dd><span className="block text-3xl font-bold tracking-tight">{time}</span><span className="mt-2 block text-soft">{more}</span></dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="full-width [--band:var(--color-mist)] bg-mist py-16 lg:py-24">
        <h2 className="section-title">How booking works</h2>
        <ol className="mt-10 grid gap-x-10 gap-y-9 md:grid-cols-3">
          {[
            ['Pick your seats', `Choose up to ${EVENT.maxSeats} free seats on the map. We hold them for you for ${EVENT.holdMinutes} minutes.`],
            [`Pay ${price} a seat`, 'Pay before the timer ends. If you do not, the seats go back and you pay nothing.'],
            ['Show your QR code', 'You get one ticket for each seat as soon as you pay. Each is scanned once at the gate.'],
          ].map(([title, body], i) => (
            <li key={title} className="flex gap-4">
              <span className="grid size-10 shrink-0 place-items-center rounded-[32%_32%_16%_16%] bg-chair font-bold shadow-[inset_0_-0.2em_0_#7f8ce8]" aria-hidden="true">{i + 1}</span>
              <div><h3 className="text-xl font-bold tracking-tight">{title}</h3><p className="mt-1.5 text-soft">{body}</p></div>
            </li>
          ))}
        </ol>
      </section>

      <section className="grid gap-x-16 gap-y-6 py-16 lg:grid-cols-[22rem_1fr] lg:py-24">
        <h2 className="section-title">Before you book</h2>
        <div className="border-b border-line">
          {QUESTIONS.map(([q, a]) => (
            <details key={q} className="question border-t border-line"><summary>{q}</summary><p className="max-w-[60ch] pb-5 text-soft">{a}</p></details>
          ))}
        </div>
      </section>

      <footer className="full-width [--band:var(--color-hall)] bg-hall py-12 text-white">
        <div className="flex flex-wrap items-center justify-between gap-6">
          <div><p className="text-2xl font-bold tracking-tight">{EVENT.name}</p><p className="text-chair">{EVENT.date}, {EVENT.venue}</p><Link to="/privacy" className="mt-2 inline-block py-1 underline underline-offset-4">Privacy</Link></div>
          {action}
        </div>
      </footer>
    </>
  )
}
