import { db } from '../src/server/db.ts'

const email = process.argv[2]?.trim().toLowerCase()
if (!email) {
  console.error('Usage: npm run make-organiser -- someone@example.com')
  process.exit(1)
}
const rows = await db()`update profiles set role = 'organiser' where email = ${email} returning name`
console.log(rows.length ? `${rows[0].name} is now an organiser.` : 'No account with that email. Sign up on the site first.')
await db().end()
