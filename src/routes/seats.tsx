import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import { useCallback, useEffect, useState } from 'react'
import { SeatMap, type Seat } from '../components/SeatMap'
import { api, message, rupees, savedPicks, useMe, usePoll } from '../lib/client'
import { EVENT, seatList, seatsTitle } from '../lib/event'

export const Route = createFileRoute('/seats')({
  component: Seats,
  head: () => ({ meta: [{ title: `Seats, ${EVENT.name}` }] }),
})

function Seats() {
  const { me, hold: held, owned, reload } = useMe()
  const navigate = useNavigate()
  const [seats, setSeats] = useState<Seat[] | null>(null)
  const [picked, setPicked] = useState<number[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const [offline, setOffline] = useState(false)
  const load = useCallback(async () => {
    try { setSeats((await api<{ seats: Seat[] }>('seats')).seats); setOffline(false) } catch { setOffline(true) }
  }, [])
  usePoll(load, 4000)

  // Coming back from the login page, keep the seats they had picked.
  useEffect(() => {
    const saved = savedPicks.get()
    if (saved.length) { setPicked(saved); savedPicks.clear() }
  }, [])

  // Drop picks that someone else took while this person was choosing.
  useEffect(() => {
    if (!seats || busy || held) return
    const lost = picked.filter((n) => seats[n - 1].state !== 'free')
    if (!lost.length) return
    setPicked(picked.filter((n) => !lost.includes(n)))
    setError(`${seatsTitle(lost)} ${lost.length === 1 ? 'was' : 'were'} just taken.`)
  }, [seats, picked, busy, held])

  const left = EVENT.maxSeats - owned.length
  // Someone who picked before logging in may already own some seats.
  useEffect(() => { if (left >= 0 && picked.length > left) setPicked(picked.slice(0, left)) }, [picked, left])
  const count = (state: Seat['state']) => seats?.filter((s) => s.state === state).length ?? 0
  const free = count('free')

  function toggle(no: number) {
    if (picked.includes(no)) { setError(''); return setPicked(picked.filter((n) => n !== no)) }
    if (picked.length >= left) return setError(owned.length ? `You already have ${owned.length}, so you can add ${left} more.` : `You can book up to ${EVENT.maxSeats} seats.`)
    setError(''); setPicked([...picked, no].sort((a, b) => a - b))
  }

  async function hold(wanted: number[] | null) {
    if (!me) {
      if (wanted) savedPicks.set(wanted)
      return void navigate({ to: '/login' })
    }
    setBusy(true); setError('')
    try {
      const b = await api<{ id: string }>('bookings', { seats: wanted })
      await reload()
      void navigate({ to: '/booking/$id', params: { id: b.id } })
    } catch (e) {
      await Promise.all([reload(), load()])
      setError(message(e))
    } finally { setBusy(false) }
  }

  const availability = !seats ? 'Checking seats'
    : free > 0 ? `${free} of ${EVENT.capacity} seats free`
    : count('held') ? `All taken, but ${count('held')} on hold may come back` : 'Sold out'
  const [title, detail] = held ? [`${seatsTitle(held.seats)} on hold`, 'Pay before the time runs out']
    : left <= 0 ? [`You have ${owned.length} tickets`, 'That is the most one person can book']
    : picked.length ? [seatsTitle(picked), `${rupees(EVENT.pricePaise * picked.length)} in total`]
    : ['Choose your seats', availability]

  return (
    <div className="grid gap-x-14 gap-y-7 pt-4 pb-36 lg:grid-cols-[21rem_1fr] lg:grid-rows-[auto_1fr] lg:items-start lg:pt-10 lg:pb-12">
      <div className="lg:row-start-1">
        <h1>Choose your seats</h1>
        <p className="mt-2 text-lg text-soft">{EVENT.name}, {EVENT.date}. {rupees(EVENT.pricePaise)} a seat, up to {EVENT.maxSeats} seats.</p>
        {owned.length > 0 && <p className="mt-2">You have {owned.length === 1 ? 'a ticket' : 'tickets'} for {seatList(owned)}. <Link to="/orders" className="link">{owned.length === 1 ? 'Show it' : 'Show them'}</Link></p>}
      </div>

      <div className="-mx-5 sm:mx-0 lg:col-start-2 lg:row-span-2 lg:row-start-1">
        <SeatMap seats={seats} picked={picked} mine={held ? [...owned, ...held.seats] : owned} locked={!!held || left <= 0} onPick={toggle} />
      </div>

      <div className="fixed inset-x-0 bottom-0 z-10 border-t border-line bg-white px-5 py-3 lg:static lg:border-0 lg:p-0">
        <div className="mx-auto max-w-xl lg:rounded-2xl lg:bg-mist lg:p-6">
          {offline && <p role="alert" className="problem mb-3">We cannot reach the seats right now{seats && ', so this map may be old'}. Trying again by itself.</p>}
          {error && <p role="alert" className="problem mb-3">{error}</p>}
          <div className="flex items-center gap-3 lg:block">
            <div className="mr-auto min-w-0" aria-live="polite">
              <p className="text-lg leading-tight font-bold lg:text-3xl lg:tracking-tight">{title}</p>
              <p className="text-[0.9375rem] text-soft lg:mt-1 lg:text-base">{detail}</p>
            </div>
            {held
              ? <Link to="/booking/$id" params={{ id: held.id }} className="btn lg:mt-5 lg:w-full">Finish paying</Link>
              : left <= 0
                ? <Link to="/orders" className="btn lg:mt-5 lg:w-full">Show my tickets</Link>
                : picked.length
                  ? <button className="btn lg:mt-5 lg:w-full" disabled={busy} onClick={() => hold(picked)}>Hold {picked.length === 1 ? 'seat' : `${picked.length} seats`}</button>
                  : <button className="btn lg:mt-5 lg:w-full" disabled={busy || !free} onClick={() => hold(null)}>Pick one for me</button>}
          </div>
          {!held && left > 0 && <p className="mt-4 hidden text-base text-soft lg:block">We hold your seats for {EVENT.holdMinutes} minutes while you pay. If you do not pay, you are not charged.</p>}
        </div>
      </div>
    </div>
  )
}
