# Headline Night tickets

A booking site for one fest event with 100 seats at ₹199. Attendees pick up to 4 seats, get 5 minutes to pay, and receive a QR ticket for each seat that works once. Organisers scan tickets and watch sales, payments and entry.

Built for CSI-VIT Round 2, Web Dev Task 1.

- **Stack:** React 19, TanStack Start, TypeScript, Tailwind, Postgres and login on Supabase, Razorpay in Test Mode, Vercel
- **Live site:** https://festmovie-ticket.vercel.app

## Run it on your computer

You need Node 22.18 or newer. Supabase and Razorpay are not needed for this.

```bash
npm install
cp .env.example .env
npm run db:local     # a local Postgres, leave it running
npm run dev          # in a second terminal, http://localhost:3000
```

This uses practice login (email or Google) and practice payments. Practice accounts are forgotten when the dev server stops. Both practice modes are refused in production.

To open the organiser desk, sign up on the site, then run:

```bash
npm run make-organiser -- you@example.com
```

The event name, date and times are in `src/lib/event.ts`.

`npm test` runs the booking tests against a real Postgres. `npm run typecheck` checks the types.

## Put it online

1. **Supabase:** create a project. Copy the project URL, the anon key, and the *transaction pooler* connection string into a file named `.env.online`, with the same names as `.env.example` and `AUTH=supabase`. Run `npm run check:online` to test them.
2. **Tables:** run `npm run db:setup:online`.
3. **Google login:** in Google Cloud, create an OAuth client of type *Web application*. Add these redirect URIs: `https://YOUR-SITE/api/google/callback` and `http://localhost:3000/api/google/callback`. Put its ID and secret in `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. In Supabase, open Authentication, turn on the Google provider and enter the same client ID and secret, so Supabase accepts logins made for this app.
   **Email sign-up is off by default.** Supabase's built-in sender only emails members of your own project, so new people would never get the confirmation email. Existing email accounts can still log in. To open it, connect Resend under Authentication, SMTP, using a domain you own, then set `EMAIL_SIGNUP=on`. Keep email confirmation on, or someone could register another person's email before they log in with Google.
4. **Razorpay:** switch to Test Mode and create keys. Add them to `.env.online` and set `PAYMENTS=razorpay`. Keys that do not start with `rzp_test_` are refused.
5. **Vercel:** import the GitHub repo and add the same variables from `.env.online`.
6. **Webhook:** in Razorpay Test Mode, add `https://YOUR-SITE/api/webhooks/razorpay` with the events `payment.authorized`, `payment.captured` and `order.paid`. Use the same secret as `RAZORPAY_WEBHOOK_SECRET`.
7. Log in once on the live site and run `npm run make-organiser:online -- your@email`.

Never commit `.env` or `.env.online`. Both are ignored by Git.

## Technical decisions

**The database decides who gets a seat.** There are exactly 100 seat rows. Holding a seat locks its row, so two people asking for the same seat are served one after the other. A unique index also stops two tickets from existing for one seat, even if the code has a bug.

**A group gets all its seats or none.** Up to 4 seats are held in one transaction and paid for once. Seats are always locked from the lowest number up, so two groups after the same seats cannot block each other forever. The limit of 4 per person counts all their bookings.

**Holds expire without a background job.** Each hold stores its end time. Once that passes, the seat counts as free the next time anyone asks. There is no timer that can fail.

**The server sets the price.** The browser never sends an amount. Before a ticket is issued, the server asks Razorpay for the payment and checks its order, amount and status.

**Payments can be reported many times.** The browser, the webhook and the "Check with Razorpay" button all call the same function. The Razorpay payment ID is the primary key, so repeats change nothing.

**Tickets are random codes.** A QR holds 128 random bits and no personal details. Check-in is one database update that only succeeds if the ticket is unused, so two gates cannot both accept it.

**Google login never puts a session in the address bar.** Google returns a one-time code, and the server swaps it for a session using a secret kept in an httpOnly cookie (PKCE). The session is also in httpOnly cookies, so scripts on the page cannot read it.

**Roles live in our database.** Every organiser request checks the role on the server. Nobody can make themselves an organiser through the site.

**Supabase's public API cannot read the tables.** Row level security is on with no policies, so all access goes through our server.

**Limits stop abuse.** Ten login attempts per email from one place in 10 minutes, 100 from everywhere together, and 12 seat holds per person in an hour. The login counts are kept in Postgres, so they hold across every copy of the server.

**The browser blocks scripts we did not write.** Each page has a content security policy with a fresh nonce. The site cannot be framed, and login cookies are httpOnly.

**The 3D is drawn without a 3D library.** The hall is one SVG. Its rows move by different amounts, which gives depth for very little code. It rests when nothing moves, and stays still for people who ask for reduced motion.

**A crowd does not overload the database.** The seat map can be reused for one second by the host, and hidden tabs stop asking for updates.

## Edge cases

| What happens | What the app does |
|---|---|
| Many people want the last seat | One gets it, the rest are told it was taken |
| Someone leaves without paying | The seat is free again after 5 minutes |
| Payment fails | The hold stays, so they can try again |
| Paid, then closed the browser | The webhook or a payment check issues the ticket |
| Paid after the hold ended, seat still free | They keep the seat |
| Paid after the hold ended, seat gone | Full refund, for the whole group if any of its seats is gone |
| One seat in a group is taken first | Nothing is held, and the page says which seat was taken |
| Someone wants more than 4 seats | Refused, counting seats they already have |
| Paid twice | One ticket, and the extra payment is refunded |
| Someone wants to see an old booking or refund | My orders lists every booking with its payments |
| Refund request fails | Shown to organisers and can be retried without refunding twice |
| Same QR scanned twice, or at two gates | Only the first is let in. The second scan shows when it was used |
| Someone holds and releases seats over and over | Stopped after 12 holds in an hour |
| Someone guesses passwords | Stopped after 10 tries in 10 minutes, without locking out the real person elsewhere |
| Copied QR | It works once. After that the gate sees when it was used and who booked it |
| Two reports of one payment arrive together | Both get the same answer, and there is one set of tickets |
| Phone is dead or QR will not scan | Organiser finds them by name, email or seat |
| Checked in by mistake | Organiser can undo it, and it is logged |

## Limits

- One event, and 4 seats per person.
- Tickets show the name of the person who booked, not each friend's name.
- Attendees cannot cancel a paid ticket themselves.
- The gate needs an internet connection.
- The first person to show a copied QR gets in, so each code should only go to the friend it is for.

## Credits

Made by Ayush Agarwal with Claude Code, which wrote much of the code. The payment flow and single-use tickets build on ideas from my earlier projects, Vurlo and Carrel.
