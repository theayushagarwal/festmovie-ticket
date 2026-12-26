import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'

export class ApiError extends Error {
  code: string
  constructor(code: string, message: string) { super(message); this.code = code }
}

export async function api<T = any>(path: string, body?: unknown): Promise<T> {
  let res: Response
  try {
    res = await fetch(`/api/${path}`, body === undefined ? undefined : {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    })
  } catch { throw new ApiError('offline', 'No connection. Check your internet and try again.') }
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new ApiError(data.code ?? 'server', data.error ?? 'Something went wrong. Try again.')
  return data
}

export const message = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong. Try again.')

type Me = { id: string; name: string; email: string; role: 'attendee' | 'organiser' }
type Value = { ready: boolean; me: Me | null; signup: boolean; hold: { id: string; seats: number[]; secondsLeft: number } | null; owned: number[]; reload: () => Promise<void> }
const MeContext = createContext<Value>(null!)
export const useMe = () => useContext(MeContext)

export function MeProvider({ children }: { children: ReactNode }) {
  const [state, set] = useState<Omit<Value, 'reload'>>({ ready: false, me: null, signup: false, hold: null, owned: [] })
  const reload = useCallback(async () => {
    try { set({ ready: true, ...(await api<Pick<Value, 'me' | 'signup' | 'hold' | 'owned'>>('me')) }) } catch { set((s) => ({ ...s, ready: true })) }
  }, [])
  useEffect(() => { void reload() }, [reload])
  // When a hold runs out, every page should stop saying the seats are theirs.
  useEffect(() => {
    if (!state.hold) return
    const t = setTimeout(reload, state.hold.secondsLeft * 1000 + 1000)
    return () => clearTimeout(t)
  }, [state.hold, reload])
  return <MeContext value={{ ...state, reload }}>{children}</MeContext>
}

/** Seats picked before logging in, kept for when the person comes back. */
export const savedPicks = {
  get(): number[] { try { return JSON.parse(sessionStorage.getItem('seats') ?? '[]') } catch { return [] } },
  set(seats: number[]) { sessionStorage.setItem('seats', JSON.stringify(seats)) },
  clear() { sessionStorage.removeItem('seats') },
}

/** Run now, then every few seconds while the tab is visible. */
export function usePoll(fn: () => Promise<unknown>, ms: number) {
  useEffect(() => {
    let stop = false
    let timer: ReturnType<typeof setTimeout>
    const tick = async () => {
      if (!document.hidden) await fn().catch(() => {})
      if (!stop) timer = setTimeout(tick, ms)
    }
    void tick()
    return () => { stop = true; clearTimeout(timer) }
  }, [fn, ms])
}

export const rupees = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN')}`
export const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })
