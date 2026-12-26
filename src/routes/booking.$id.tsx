import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import { Tilt } from '../components/Tilt'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { api, clock, message, rupees, useMe, usePoll } from '../lib/client'
import { EVENT, seatLabel, seatList, seatsTitle } from '../lib/event'
import { logoPng } from '../lib/logo'

export const Route = createFileRoute('/booking/$id')({
  component: BookingPage,
  head: () => ({ meta: [{ title: `Your booking, ${EVENT.name}` }] }),
})

type Booking = {
  id: string; seat_nos: number[]; amount_paise: number; seconds_left: number; razorpay_order_id: string | null
  status: 'held' | 'paid' | 'cancelled' | 'expired'
  tickets: { seat_no: number; code: string; checked_in_at: string | null }[]
  refund: { status: 'refund_due' | 'refunded'; reason: string } | null
}

declare global { interface Window { Razorpay?: any } }

const loadCheckout = () => new Promise<void>((ok, fail) => {
  if (window.Razorpay) return ok()
  const s = document.createElement('script')
  s.src = 'https://checkout.razorpay.com/v1/checkout.js'
  s.onload = () => ok()
  s.onerror = () => fail(new Error('The payment window did not load. Check your connection and try again.'))
  document.head.append(s)
})

function BookingPage() {
  const { id } = Route.useParams()
  const { me, ready, reload } = useMe()
  const navigate = useNavigate()
  const [b, setB] = useState<Booking | null>(null)
  const [endsAt, setEndsAt] = useState(0)
  const [now, setNow] = useState(() => Date.now())
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [practice, setPractice] = useState(false)

  const load = useCallback(async () => {
    if (!me) return
    try {
      const { booking } = await api<{ booking: Booking }>(`bookings/${id}`)
      setB(booking); setEndsAt(Date.now() + booking.seconds_left * 1000)
    } catch (e) { setNote(message(e)) }
  }, [id, me])
  usePoll(load, 5000)
  // A payment can also be confirmed by Razorpay's notification while this page is open.
  useEffect(() => { if (b?.status) void reload() }, [b?.status, reload])
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 500); return () => clearInterval(t) }, [])

  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setNote('')
    try { await fn() } catch (e) { setNote(message(e)) } finally { setBusy(false); await load(); await reload() }
  }
  const confirm = (paymentId: string, signature: string) => run(async () => {
    const { result } = await api(`bookings/${id}/paid`, { paymentId, signature })
    if (result === 'pending') setNote('Razorpay is still processing this payment. This page will update by itself.')
  })
  const pay = () => run(async () => {
    const o = await api<{ orderId: string; amountPaise: number; keyId: string; secondsLeft: number }>(`bookings/${id}/order`, {})
    if (o.keyId === 'fake') return setPractice(true)
    const [image] = await Promise.all([logoPng(), loadCheckout()])
    const checkout = new window.Razorpay({
      key: o.keyId, order_id: o.orderId, amount: o.amountPaise, currency: 'INR', image,
      // Small screens hide the description, so the seat is in the title too.
      name: `${EVENT.name}, ${b!.seat_nos.length === 1 ? 'seat' : 'seats'} ${b!.seat_nos.map(seatLabel).join(', ')}`, description: `${EVENT.date}, ${EVENT.venue}`, timeout: o.secondsLeft, prefill: { name: me!.name, email: me!.email },
      theme: { color: '#141a4a' },
      // Test Mode shows a UPI code that no real app can pay, so only offer what works.
      config: { display: { hide: ['upi', 'emi', 'paylater', 'wallet'].map((method) => ({ method })), preferences: { show_default_blocks: true } } },
      handler: (r: any) => void confirm(r.razorpay_payment_id, r.razorpay_signature),
    })
    checkout.on('payment.failed', () => setNote('That payment did not go through. You can try again until your time runs out.'))
    checkout.open()
  })
  const practicePay = (fail: boolean) => run(async () => {
    setPractice(false)
    const p = await api('dev/pay', { bookingId: id, fail })
    if (fail) return setNote('That payment did not go through. You can try again until your time runs out.')
    await api(`bookings/${id}/paid`, p)
  })
  const check = () => run(async () => {
    const { result } = await api(`bookings/${id}/check`, {})
    if (result === 'pending') setNote('Razorpay has no completed payment for this booking.')
  })
  const release = () => run(async () => { await api(`bookings/${id}/cancel`, {}); await reload(); void navigate({ to: '/' }) })

  if (ready && !me) return <div className="py-12"><h1>Log in to see this booking</h1><Link to="/login" className="btn mt-6">Log in</Link></div>
  if (!b) return <p className="py-12" role="status">{note || 'Loading your booking'}</p>

  const left = Math.max(0, Math.ceil((endsAt - now) / 1000))
  const one = b.seat_nos.length === 1
  const title = seatsTitle(b.seat_nos)
  const price = rupees(b.amount_paise)
  const alert = note && <p role="alert" className="problem mt-6">{note}</p>
  const checkAgain = b.razorpay_order_id && !b.refund && !practice &&
    <p className="mt-6 text-soft">Paid, but nothing changed? <button className="link" disabled={busy} onClick={check}>Check my payment</button></p>

  if (b.status === 'paid') return <Tickets b={b} name={me!.name} />
  if (b.status === 'held') return (
    <div className="mx-auto grid max-w-4xl items-center gap-x-16 py-8 md:grid-cols-[1fr_19rem] lg:py-14">
      <div>
      <h1>{title} {one ? 'is' : 'are'} held for you</h1>
      <div className="mt-8 flex items-baseline justify-between gap-4">
        <p>Time left to pay</p>
        <p role="timer" className={`text-4xl font-bold tracking-tight tabular-nums ${left <= 60 ? 'text-alert' : ''}`}>{Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}</p>
      </div>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-line" aria-hidden="true">
        <div className={`h-full rounded-full ${left <= 60 ? 'bg-alert' : 'bg-signal'}`} style={{ width: `${(left / (EVENT.holdMinutes * 60)) * 100}%` }} />
      </div>
      <dl className="mt-8 grid grid-cols-[1fr_auto] gap-y-3 border-y border-line py-5">
        <dt className="text-soft">Event</dt><dd className="text-right">{EVENT.name}</dd>
        <dt className="text-soft">{one ? 'Seat' : 'Seats'}</dt><dd className="text-right">{seatList(b.seat_nos)}{!one && `, ${rupees(EVENT.pricePaise)} each`}</dd>
        <dt className="text-lg font-bold">Total</dt><dd className="text-right text-lg font-bold">{price}</dd>
      </dl>
      {alert}
      {practice ? (
        <div className="mt-6 rounded-2xl bg-mist p-5">
          <h2>Practice payment</h2>
          <p className="mt-1 text-soft">Razorpay is not connected on this computer. Choose what should happen.</p>
          <div className="mt-4 flex flex-wrap gap-3">
            <button className="btn" onClick={() => practicePay(false)}>Payment works</button>
            <button className="btn btn-quiet" onClick={() => practicePay(true)}>Payment fails</button>
          </div>
        </div>
      ) : (
        <div className="mt-6 grid gap-3">
          <p className="rounded-xl bg-mist px-4 py-3"><strong>This is a test payment. No real money moves.</strong> In Razorpay, choose Netbanking, pick any bank, then press Success on the practice bank page.</p>
          <button className="btn" disabled={busy || left === 0} onClick={pay}>Pay {price}</button>
          <button className="btn btn-quiet" disabled={busy} onClick={release}>Release {one ? 'this seat' : 'these seats'}</button>
        </div>
      )}
      {checkAgain}
      </div>
      <div className="hidden md:block" aria-hidden="true">
        <TicketCard seat={seatLabel(b.seat_nos[0])} name={me!.name}>
          <div className="grid aspect-square place-items-center rounded-xl border-2 border-dashed border-[#a9aecb] p-8 text-center font-semibold text-soft">Your {one ? 'QR code appears' : `${b.seat_nos.length} QR codes appear`} here after you pay</div>
        </TicketCard>
      </div>
    </div>
  )
  return (
    <div className="mx-auto max-w-lg py-8 lg:py-14">
      <h1>{b.status === 'expired' ? 'Your 5 minutes ran out' : `You released ${title.replace('Seat', 'seat')}`}</h1>
      <p className="mt-5 text-lg">{!b.refund
        ? `You have not been charged for ${title.replace('Seat', 'seat')}.`
        : b.refund.status === 'refunded'
          ? `We could not give you ${title.replace('Seat', 'seat')}, so your payment is on its way back in full. Banks usually take 5 to 7 working days.`
          : 'We owe you a full refund. It has not gone through yet, and the organisers can see it.'}</p>
      {alert}
      <Link to="/seats" className="btn mt-7">Choose seats again</Link>
      {checkAgain}
    </div>
  )
}

function Tickets({ b, name }: { b: Booking; name: string }) {
  const { owned } = useMe()
  const many = b.tickets.length > 1
  const used = b.tickets.filter((t) => t.checked_in_at).length
  return (
    <div className="mx-auto max-w-4xl py-8 lg:py-14">
      <h1>{seatsTitle(b.seat_nos)} {many ? 'are' : 'is'} booked</h1>
      <p className="mt-4 max-w-[60ch] text-lg">{many
        ? 'Slide to see each ticket. Save each one and send it to the friend it is for.'
        : 'Show this code at the gate.'}</p>
      <p className="mt-2 max-w-[60ch] text-soft">Each code lets one person in, once.{used > 0 && many && ` ${used} of ${b.tickets.length} used so far.`}</p>
      {b.refund && <p className="mt-4 font-semibold">{b.refund.status === 'refunded' ? 'We received an extra payment for this booking and sent it back in full.' : 'We owe you a refund for an extra payment. The organisers can see it.'}</p>}
      {many ? <Slides b={b} name={name} /> : <div className="mt-10"><Ticket t={b.tickets[0]} name={name} /></div>}
      {owned.length > 0 && owned.length < EVENT.maxSeats && <p className="mt-10 text-center text-soft">Bringing friends? <Link to="/seats" className="link">Add more seats</Link></p>}
    </div>
  )
}

/** Several tickets side by side. Swipe, or press a seat to jump to its ticket. */
function Slides({ b, name }: { b: Booking; name: string }) {
  const track = useRef<HTMLUListElement>(null)
  // Start at the first ticket that still works.
  const [at, setAt] = useState(() => Math.max(0, b.tickets.findIndex((t) => !t.checked_in_at)))
  const go = (i: number, behavior: ScrollBehavior) => {
    const ul = track.current!, li = ul.children[i] as HTMLElement
    ul.scrollTo({ left: li.offsetLeft - (ul.clientWidth - li.offsetWidth) / 2, behavior })
  }
  useEffect(() => { if (at) go(at, 'instant') }, [])
  const scrolled = () => {
    const ul = track.current!, middle = ul.scrollLeft + ul.clientWidth / 2
    const far = [...ul.children].map((c) => Math.abs((c as HTMLElement).offsetLeft + (c as HTMLElement).offsetWidth / 2 - middle))
    setAt(far.indexOf(Math.min(...far)))
  }
  return (
    <section aria-label="Your tickets" className="mt-8">
      <div className="flex justify-center gap-2">
        {b.tickets.map((t, i) => (
          <button key={t.seat_no} aria-label={`Show ticket ${seatLabel(t.seat_no)}`} aria-current={i === at}
            onClick={() => go(i, matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth')}
            className={`min-h-11 min-w-14 cursor-pointer rounded-lg px-3 font-bold ${i === at ? 'bg-hall text-lamp' : 'bg-mist text-ink hover:bg-line'} ${t.checked_in_at ? 'line-through' : ''}`}>{seatLabel(t.seat_no)}</button>
        ))}
      </div>
      <ul ref={track} onScroll={scrolled} className="slides">
        {b.tickets.map((t, i) => <li key={t.seat_no} data-off={i !== at || undefined}><Ticket t={t} name={name} /></li>)}
      </ul>
    </section>
  )
}

function Ticket({ t, name }: { t: Booking['tickets'][number]; name: string }) {
  const [qr, setQr] = useState('')
  const [broken, setBroken] = useState(false)
  useEffect(() => { void import('qrcode').then(({ default: q }) => q.toDataURL(t.code, { width: 640, margin: 1, errorCorrectionLevel: 'M' })).then(setQr).catch(() => setBroken(true)) }, [t.code])
  const seat = seatLabel(t.seat_no)
  return (
    <div>
      <TicketCard seat={seat} name={name}>{qr
        ? <img src={qr} alt={`QR code for seat ${seat}`} className={`aspect-square w-full ${t.checked_in_at ? 'opacity-20' : ''}`} />
        : <div className="grid aspect-square w-full place-items-center p-8 text-center">{broken && 'The code did not load. Reload this page, or give your name at the gate.'}</div>}</TicketCard>
      {qr && !t.checked_in_at && <p className="mt-5 text-center"><button className="btn btn-quiet" onClick={() => void saveTicket(qr, seat, name)}>Save ticket {seat}</button></p>}
      {t.checked_in_at && <p className="mt-4 text-center font-semibold">Used at {clock(t.checked_in_at)}. It cannot be used again.</p>}
    </div>
  )
}

/** Saves a picture with the seat and event on it, so a friend knows what the code is for. */
async function saveTicket(qr: string, seat: string, name: string) {
  const img = new Image()
  img.src = qr
  await img.decode()
  const c = document.createElement('canvas')
  c.width = 720; c.height = 1000
  const g = c.getContext('2d')!
  g.fillStyle = '#fff'; g.fillRect(0, 0, 720, 720)
  g.fillStyle = '#141a4a'; g.fillRect(0, 720, 720, 280)
  g.drawImage(img, 40, 40, 640, 640)
  const font = getComputedStyle(document.body).fontFamily
  g.fillStyle = '#ffc247'; g.font = `700 110px ${font}`; g.textAlign = 'right'; g.fillText(seat, 680, 950)
  g.fillStyle = '#fff'; g.textAlign = 'left'; g.font = `700 40px ${font}`; g.fillText(EVENT.name, 40, 790)
  g.font = `500 28px ${font}`
  for (const [i, line] of [`${EVENT.date}, ${EVENT.starts}`, EVENT.venue, `Booked by ${name}`].entries()) g.fillText(line, 40, 840 + i * 42, i === 2 ? 420 : 640)
  const a = document.createElement('a')
  a.href = c.toDataURL('image/png'); a.download = `${EVENT.name} ${seat}.png`; a.click()
}

function TicketCard({ seat, name, children }: { seat: string; name: string; children: ReactNode }) {
  return (
    <Tilt className="ticket mx-auto w-full max-w-[21rem]">
      <div className="ticket-top">{children}</div>
      <div className="ticket-stub flex items-end justify-between gap-4">
        <div className="min-w-0">
          <p className="text-lg font-bold break-words">{name}</p>
          <p className="text-chair">{EVENT.name}</p>
          <p className="text-chair">{EVENT.date}, {EVENT.starts}</p>
        </div>
        <p className="text-5xl leading-none font-bold tracking-tight text-lamp"><span className="sr-only">Seat </span>{seat}</p>
      </div>
    </Tilt>
  )
}
