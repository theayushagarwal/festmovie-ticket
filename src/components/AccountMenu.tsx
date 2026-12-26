import { Link, useNavigate, useRouterState } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { api, savedPicks, useMe } from '../lib/client'

const item = 'flex min-h-11 w-full cursor-pointer items-center rounded-lg px-3 text-left font-semibold hover:bg-mist aria-[current=page]:text-signal'

export function AccountMenu() {
  const { me, hold, reload } = useMe()
  const navigate = useNavigate()
  const path = useRouterState({ select: (s) => s.location.pathname })
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)

  useEffect(() => setOpen(false), [path])
  useEffect(() => {
    if (!open) return
    const away = (e: Event) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); button.current?.focus() } }
    document.addEventListener('pointerdown', away)
    document.addEventListener('focusin', away)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('focusin', away)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  if (!me) return null
  const close = () => setOpen(false)
  const logout = async () => { close(); savedPicks.clear(); await api('logout', {}).catch(() => {}); await reload(); void navigate({ to: '/' }) }
  return (
    <div ref={box} className="relative">
      <button ref={button} type="button" aria-label="Your account" aria-expanded={open} aria-controls="account-menu" onClick={() => setOpen(!open)}
        className="grid size-11 cursor-pointer place-items-center rounded-full bg-hall text-lg font-bold text-white hover:bg-signal aria-expanded:bg-signal">
        {(me.name.trim()[0] ?? me.email[0]).toUpperCase()}
      </button>
      {open && (
        <div id="account-menu" className="absolute right-0 top-full mt-2 w-72 max-w-[calc(100vw-2.5rem)] rounded-xl border border-line bg-white p-2 shadow-[0_12px_32px_rgb(20_26_74/0.18)]">
          <div className="mb-2 border-b border-line px-3 pt-1 pb-3">
            <p className="truncate font-bold">{me.name}</p>
            <p className="truncate text-sm font-normal text-soft" title={me.email}>{me.email}</p>
          </div>
          {hold && <Link to="/booking/$id" params={{ id: hold.id }} onClick={close} className={item}>Finish paying</Link>}
          <Link to="/orders" onClick={close} className={item}>My orders</Link>
          {me.role === 'organiser' && <Link to="/organiser" onClick={close} className={item}>Organiser desk</Link>}
          <button type="button" onClick={logout} className={item}>Log out</button>
        </div>
      )}
    </div>
  )
}
