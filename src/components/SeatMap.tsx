import { seatLabel } from '../lib/event'

export type Seat = { no: number; state: 'free' | 'held' | 'sold' }
const WORDS = { free: 'free', held: 'held by someone', sold: 'sold', yours: 'yours' }

// Rows bend toward the stage: the further a seat is from the aisle, the higher it sits.
const bend = (i: number) => {
  const d = i < 5 ? 4 - i : i - 5
  return { transform: `translateY(${-(d * d * 3.4).toFixed(1)}%) rotate(${(i < 5 ? 1 : -1) * d * 1.8}deg)` }
}

export function SeatMap({ seats, picked, mine, locked, onPick }: {
  seats: Seat[] | null; picked: number[]; mine: number[]; locked: boolean; onPick: (no: number) => void
}) {
  return (
    <section aria-label="Seat map" className="hall">
      <div className="stage">Stage</div>
      <div className="rows">
        {[...'ABCDEFGHIJ'].map((letter, r) => {
          const seat = (i: number) => {
            const no = r * 10 + i + 1
            const state = mine.includes(no) ? 'yours' : seats?.[no - 1].state ?? 'free'
            return (
              <button key={no} className="seat" style={bend(i)} data-state={state}
                disabled={!seats || state !== 'free' || locked}
                aria-pressed={picked.includes(no) && state === 'free'}
                aria-label={`Seat ${seatLabel(no)}, ${WORDS[state]}`} onClick={() => onPick(no)}>{i + 1}</button>
            )
          }
          return (
            <div className="row" key={letter}>
              <span style={{ transform: 'translateY(-45%)' }}>{letter}</span>
              {[0, 1, 2, 3, 4].map(seat)}<i />{[5, 6, 7, 8, 9].map(seat)}
              <span style={{ transform: 'translateY(-45%)' }} aria-hidden="true">{letter}</span>
            </div>
          )
        })}
      </div>
      <ul className="relative mt-6 flex flex-wrap justify-center gap-x-6 gap-y-2 text-[0.9375rem]">
        {([['free', 'Free'], ...(mine.length ? [['yours', 'Yours']] : []), ['held', 'On hold'], ['sold', 'Sold']]).map(([state, label]) => (
          <li key={state} className="flex items-center gap-2"><span className="seat w-5" data-state={state} aria-hidden="true" />{label}</li>
        ))}
      </ul>
    </section>
  )
}
