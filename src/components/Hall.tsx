import { useEffect, useRef } from 'react'
import type { Seat } from './SeatMap'

// The hall seen from the back row. Rows get smaller toward the stage and bend
// around it. Values are rounded so the server and the browser agree on them.
const ROWS = Array.from({ length: 10 }, (_, row) => {
  const size = 38 + row * 5.6
  return Array.from({ length: 10 }, (_, i) => {
    const side = i < 5 ? i - 5 : i - 4
    const x = 500 + side * size + (i < 5 ? 0.5 : -0.5) * size * 0.45
    const y = 214 + row * 27 + row * row * 1.35 - side ** 2 * size * 0.022
    return { no: row * 10 + i + 1, x: +x.toFixed(1), y: +y.toFixed(1), k: +(size / 100).toFixed(3) }
  })
})

// People seen from behind. The mix is fixed per seat, so nobody changes clothes between visits.
const HAIR = ['#1b1420', '#3a2318', '#120f1d', '#5a3420', '#2a1a2e']
const SHIRTS = ['#ffc247', '#ff7d6b', '#f4f0ff', '#39b58a', '#ff9f43', '#e5539b']

function Person({ no }: { no: number }) {
  const long = no % 3 === 0
  return (
    <g className="sitter">
      <path d="M-46 60 V22 Q-44 -6 -14 -9 H14 Q44 -6 46 22 V60 Z" fill={SHIRTS[(no * 7) % 6]} />
      <path d="M-9 -24 H9 V-4 Q0 3 -9 -4 Z" fill={['#c68863', '#a56a47', '#8a5538'][no % 3]} />
      <path d={long ? 'M-23 -40 Q-23 -66 0 -66 Q23 -66 23 -40 L26 4 Q0 14 -26 4 Z' : 'M-21 -42 Q-21 -66 0 -66 Q21 -66 21 -42 Q21 -19 0 -17 Q-21 -19 -21 -42 Z'} fill={HAIR[(no * 3) % 5]} />
    </g>
  )
}

/**
 * One chair for every seat. A person sits down in it when that seat is sold.
 *
 * The depth is parallax: the hall follows the pointer, and near rows move further
 * than far ones. It needs no 3D library and moves only 11 layers.
 */
export function Hall({ seats, mine = [] }: { seats: Seat[] | null; mine?: number[] }) {
  const sold = seats?.filter((s) => s.state === 'sold').length ?? 0
  const svg = useRef<SVGSVGElement>(null)

  useEffect(() => {
    const el = svg.current!
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const layers = [...el.querySelectorAll<SVGGElement>('[data-depth]')]
    const to = { x: 0, y: 0 }, at = { x: 0, y: 0 }
    let frame = 0, visible = true
    const draw = () => {
      at.x += (to.x - at.x) * 0.12; at.y += (to.y - at.y) * 0.12
      for (const g of layers) {
        const d = Number(g.dataset.depth)
        g.style.transform = `translate(${(at.x * d).toFixed(2)}px, ${(at.y * d * 0.45).toFixed(2)}px)`
      }
      // Stop drawing as soon as everything has settled.
      frame = Math.abs(to.x - at.x) + Math.abs(to.y - at.y) > 0.002 ? requestAnimationFrame(draw) : 0
    }
    const wake = () => { if (visible && !frame) frame = requestAnimationFrame(draw) }
    const point = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return
      to.x = (e.clientX / innerWidth) * 2 - 1; to.y = (e.clientY / innerHeight) * 2 - 1
      wake()
    }
    const scroll = () => { if (!matchMedia('(hover: hover)').matches) { to.y = Math.min(1, scrollY / 400); wake() } }
    const seen = new IntersectionObserver(([e]) => { visible = e.isIntersecting })
    seen.observe(el)
    addEventListener('pointermove', point, { passive: true })
    addEventListener('scroll', scroll, { passive: true })
    return () => { cancelAnimationFrame(frame); seen.disconnect(); removeEventListener('pointermove', point); removeEventListener('scroll', scroll) }
  }, [])

  return (
    <svg ref={svg} viewBox="0 0 1000 640" role="img" className="block w-full overflow-visible"
      aria-label={`The hall from the back row. ${sold} of 100 seats have someone in them.`}>
      <defs>
        <linearGradient id="beam" x2="0" y2="1"><stop stopColor="#ffd98a" stopOpacity="0.55" /><stop offset="1" stopColor="#ffd98a" stopOpacity="0" /></linearGradient>
        <linearGradient id="back" x2="0.35" y2="1"><stop stopColor="#d6dcff" /><stop offset="0.55" stopColor="#aab5fb" /><stop offset="1" stopColor="#7f8ce8" /></linearGradient>
        <radialGradient id="glow" cy="0.35" r="0.75"><stop stopColor="#ffe3a6" /><stop offset="1" stopColor="#ffb52e" /></radialGradient>
        <linearGradient id="fold" x2="1" y2="0"><stop stopColor="#2734b8" /><stop offset="0.3" stopColor="#5563f2" /><stop offset="0.5" stopColor="#2c39c4" /><stop offset="0.8" stopColor="#4a58ea" /><stop offset="1" stopColor="#202b9c" /></linearGradient>
      </defs>
      <g data-depth="3">
        <path d="M330 150 L670 150 L960 620 L40 620 Z" fill="url(#beam)" opacity="0.6" />
        <path d="M300 34 H700 V140 H300 Z" fill="url(#glow)" />
        <path d="M300 34 H352 Q346 96 318 140 H300 Z" fill="url(#fold)" /><path d="M700 34 H648 Q654 96 682 140 H700 Z" fill="url(#fold)" />
        <path d="M270 140 H730 L748 158 H252 Z" fill="#f0ab2a" /><path d="M252 158 H748 V170 H252 Z" fill="#a66d0c" />
        <path d="M500 142 V96 M486 142 H514" stroke="#12163a" strokeWidth="4" strokeLinecap="round" /><circle cx="500" cy="91" r="7" fill="#12163a" />
      </g>
      {ROWS.map((row, r) => (
        <g key={r} data-depth={+(4 + r * r * 0.25).toFixed(1)}>
          <g className="hall-row" style={{ animationDelay: `${r * 35}ms` }}>
            {row.map((s) => {
              const taken = seats?.[s.no - 1].state === 'sold'
              return (
                <g key={s.no} transform={`translate(${s.x} ${s.y}) scale(${s.k})`}>
                  {taken && !mine.includes(s.no) && <Person no={s.no} />}
                  <path d="M-36 88 V24 Q-36 0 -14 0 H26 Q48 0 48 24 V84 L43 92 Z" fill={mine.includes(s.no) ? '#a66d0c' : '#3a4599'} />
                  <path d="M-43 86 V26 Q-43 4 -20 4 H20 Q43 4 43 26 V86 Z" fill={mine.includes(s.no) ? '#ffc247' : 'url(#back)'} />
                </g>
              )
            })}
          </g>
        </g>
      ))}
    </svg>
  )
}
