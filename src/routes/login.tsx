import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import { useEffect, useState, type FormEvent } from 'react'
import { Hall } from '../components/Hall'
import type { Seat } from '../components/SeatMap'
import { api, message, savedPicks, useMe } from '../lib/client'
import { EVENT, seatsTitle } from '../lib/event'

export const Route = createFileRoute('/login')({
  component: Login,
  head: () => ({ meta: [{ title: `Log in, ${EVENT.name}` }] }),
})

function Login() {
  const { reload, ready, signup } = useMe()
  const navigate = useNavigate()
  const [isNew, setNew] = useState(false)
  const [error, setError] = useState('')
  const [sent, setSent] = useState(false)
  const [busy, setBusy] = useState(false)

  const [seats, setSeats] = useState<Seat[] | null>(null)
  const [picked, setPicked] = useState<number[]>([])

  useEffect(() => {
    setPicked(savedPicks.get())
    void api<{ seats: Seat[] }>('seats').then((r) => setSeats(r.seats)).catch(() => {})
    if (new URLSearchParams(location.search).get('problem') === 'google')
      setError('Google login did not finish. Try again, or use your email.')
  }, [])

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setBusy(true); setError('')
    try {
      const r = await api(isNew ? 'signup' : 'login', Object.fromEntries(new FormData(e.currentTarget)))
      if (r.confirmEmail) return setSent(true)
      await reload()
      void navigate({ to: '/seats' })
    } catch (e) { setError(message(e)) } finally { setBusy(false) }
  }

  const some = picked.length > 0
  if (sent) return (
    <div className="mx-auto max-w-md py-10 lg:py-16">
      <h1>Check your email</h1>
      <p className="mt-4">Open the link we sent you, then come back and log in.</p>
      <button className="btn mt-6" onClick={() => { setSent(false); setNew(false) }}>Log in</button>
    </div>
  )
  return (
    <div className="grid items-center gap-x-16 py-8 lg:grid-cols-[1fr_24rem] lg:py-10">
      <div className="hidden overflow-hidden rounded-3xl bg-hall text-white lg:block">
        <div className="px-9 pt-9">
          <p className="text-3xl font-bold tracking-tight">{some ? `You picked ${seatsTitle(picked).replace('Seat', 'seat')}` : EVENT.name}</p>
          <p className="mt-1 text-lg text-chair">{some ? 'Log in to hold them before someone else does.'.replace('them', picked.length === 1 ? 'it' : 'them') : `${EVENT.date}, ${EVENT.starts}`}</p>
        </div>
        <Hall seats={seats} mine={picked} />
      </div>
      <div className="mx-auto w-full max-w-md">
      {some && <p className="mb-5 rounded-lg bg-mist px-4 py-3 font-semibold lg:hidden">You picked {seatsTitle(picked).replace('Seat', 'seat')}. Log in to hold {picked.length === 1 ? 'it' : 'them'}.</p>}
      <h1>{isNew ? 'Create your account' : 'Log in to book'}</h1>
      {error && <p role="alert" className="problem mt-6">{error}</p>}
      <a href="/api/google" className="btn btn-quiet mt-8 w-full gap-3"><GoogleMark />Continue with Google</a>
      <p className="mt-6 flex items-center gap-4 text-soft before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">{signup ? 'or use your email' : 'or log in with your email'}</p>
      <form method="post" onSubmit={submit} className="mt-6 grid gap-5">
        {isNew && <label className="grid gap-1.5 font-semibold">Name, as on your ID
          <input name="name" required maxLength={80} autoComplete="name" className="field" /></label>}
        <label className="grid gap-1.5 font-semibold">Email
          <input name="email" type="email" required autoComplete="email" className="field" /></label>
        <label className="grid gap-1.5 font-semibold">Password{isNew && ' (8 characters or more)'}
          <input name="password" type="password" required minLength={isNew ? 8 : undefined} maxLength={72}
            autoComplete={isNew ? 'new-password' : 'current-password'} className="field" /></label>
        <button className="btn" disabled={busy}>{isNew ? 'Create account' : 'Log in'}</button>
      </form>
      {signup && <button className="link mt-6 py-2" onClick={() => { setNew(!isNew); setError('') }}>
        {isNew ? 'I already have an account' : 'I am new here, create an account'}
      </button>}
      {ready && !signup && <p className="mt-6">New here? Use Continue with Google. It makes your account for you.</p>}
      <p className="mt-2 text-soft">See <Link to="/privacy" className="link">what we keep about you</Link>.</p>
      </div>
    </div>
  )
}

const GoogleMark = () => (
  <svg viewBox="0 0 48 48" className="size-5" aria-hidden="true">
    <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
    <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
    <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24s.92 7.54 2.56 10.78l7.97-6.19z" />
    <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
  </svg>
)
