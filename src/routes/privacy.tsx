import { createFileRoute } from '@tanstack/react-router'
import { EVENT } from '../lib/event'

export const Route = createFileRoute('/privacy')({
  component: Privacy,
  head: () => ({ meta: [{ title: `Privacy, ${EVENT.name}` }] }),
})

const mail = <a className="link" href={`mailto:${EVENT.contact}`}>{EVENT.contact}</a>
const PARTS = [
  ['What we keep', 'Your name and email address from Google or from the sign-up form, your bookings and payment IDs, and the time you were checked in at the gate. We also count login attempts for a short time, by email or internet address, to stop password guessing.'],
  ['What we use it for', 'To log you in, hold your seat, confirm your payment, show your ticket and check it at the gate. Nothing else. There are no adverts and no tracking.'],
  ['Google login', 'Google tells us your name, email address and profile picture link. We cannot see your Google password, your emails, your contacts or your files.'],
  ['Who else handles it', 'Supabase stores accounts and bookings. Razorpay handles payments, and asks for your phone number itself. We never see your card or bank details. Event organisers can see your name, email, seat and payment status.'],
  ['Cookies', 'Only the ones that keep you logged in. They go away when you log out.'],
] as const

function Privacy() {
  return (
    <article className="mx-auto max-w-2xl py-8 lg:py-14">
      <h1>Privacy</h1>
      <p className="mt-5 text-lg">{EVENT.name} is a student project made for a CSI-VIT selection task. The event is not real, and every payment is a Razorpay test payment, so no money moves.</p>
      {PARTS.map(([title, text]) => <section key={title} className="mt-8"><h2>{title}</h2><p className="mt-2 text-soft">{text}</p></section>)}
      <section className="mt-8"><h2>Deleting your data</h2><p className="mt-2 text-soft">Write to {mail} from the email you signed up with, and we will delete your account and bookings.</p></section>
      <p className="mt-10 border-t border-line pt-5 text-soft">Last updated 26 December 2026.</p>
    </article>
  )
}
