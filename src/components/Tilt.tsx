import { useRef, type ReactNode, type PointerEvent } from 'react'

/** Turns with the mouse like a card held in the hand. Stays flat on phones, where a scanner has to read it. */
export function Tilt({ children, className = '' }: { children: ReactNode; className?: string }) {
  const card = useRef<HTMLDivElement>(null)
  const move = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse' || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const box = e.currentTarget.getBoundingClientRect()
    const x = (e.clientX - box.left) / box.width - 0.5, y = (e.clientY - box.top) / box.height - 0.5
    card.current!.style.transform = `rotateY(${(x * 16).toFixed(1)}deg) rotateX(${(-y * 12).toFixed(1)}deg)`
  }
  const rest = () => { card.current!.style.transform = '' }
  return <div className={`tilt ${className}`} onPointerMove={move} onPointerLeave={rest}><div ref={card} className="tilt-card">{children}</div></div>
}
