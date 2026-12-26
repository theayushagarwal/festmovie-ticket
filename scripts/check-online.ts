// Checks the settings in .env.online without ever printing them.
import postgres from 'postgres'

const env = (k: string) => process.env[k]?.trim() ?? ''
let problems = 0
const say = (ok: boolean, good: string, bad: string) => { console.log(`${ok ? 'OK     ' : 'PROBLEM'} ${ok ? good : bad}`); if (!ok) problems++; return ok }

const db = env('DATABASE_URL')
if (say(/^postgres(ql)?:\/\//.test(db), 'Database address is filled in', 'DATABASE_URL is empty or does not start with postgresql://')
  && say(!/\[|\]/.test(db), 'Database password is filled in', 'Replace [YOUR-PASSWORD], brackets included, in DATABASE_URL')
  && say(/:6543\//.test(db), 'Uses the transaction pooler', 'Use the Transaction pooler address, the one with port 6543')) {
  try {
    const sql = postgres(db, { prepare: false, max: 1, connect_timeout: 15, ssl: 'require', onnotice: () => {} })
    const [r] = await sql`select to_regclass('public.seats') is not null as ready`
    say(true, r.ready ? 'Database connects, and the tables exist' : 'Database connects. The tables are not created yet', '')
    await sql.end()
  } catch (e: any) { say(false, '', `Database did not connect (${e.code ?? 'unknown reason'}). Check the password. Symbols such as @ # / : in it must be URL-encoded`) }
}

const url = env('SUPABASE_URL').replace(/\/$/, ''), key = env('SUPABASE_ANON_KEY')
const role = key.startsWith('eyJ') ? (() => { try { return JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString()).role } catch { return '' } })() : ''
const urlOk = say(/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(url), 'Project URL looks right', 'SUPABASE_URL should look like https://something.supabase.co')
const keyOk = say(role === 'anon' || key.startsWith('sb_publishable_'), 'Key is the public one', key.startsWith('sb_secret_') || role === 'service_role'
  ? 'That is the SECRET key. Use the publishable or anon key instead' : 'SUPABASE_ANON_KEY is empty or not a publishable/anon key')
if (urlOk && keyOk) {
  const res = await fetch(`${url}/auth/v1/settings`, { headers: { apikey: key }, signal: AbortSignal.timeout(15_000) }).catch(() => null)
  if (say(!!res?.ok, 'Supabase login answers', 'Supabase did not accept the URL and key together')) {
    const s = await res!.json()
    console.log(`        Google login: ${s.external?.google ? 'on' : 'off'}. Email confirmation: ${s.mailer_autoconfirm ? 'off' : 'on'}.`)
  }
}
console.log(problems ? '\nFix the problems above, save the file and run this again.' : '\nAll good.')
