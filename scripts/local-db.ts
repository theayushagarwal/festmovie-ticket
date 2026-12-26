// A throwaway Postgres for development: no Docker or Supabase account needed.
import { existsSync, readFileSync } from 'node:fs'
import EmbeddedPostgres from 'embedded-postgres'
import postgres from 'postgres'

const pg = new EmbeddedPostgres({
  databaseDir: '.localdb', user: 'postgres', password: 'postgres', port: 5433, persistent: true,
  onLog: () => {},
})
if (!existsSync('.localdb/PG_VERSION')) await pg.initialise()
await pg.start()
const sql = postgres('postgres://postgres:postgres@localhost:5433/postgres', { onnotice: () => {} })
await sql.unsafe(readFileSync('db/schema.sql', 'utf8'))
await sql.end()
console.log('Local database ready on port 5433. Press Ctrl+C to stop.')
for (const s of ['SIGINT', 'SIGTERM'] as const) process.on(s, async () => { await pg.stop(); process.exit(0) })
