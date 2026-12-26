import { createHash } from 'node:crypto'
import type { Sql } from './db.ts'
import { AppError } from './errors.ts'

/**
 * Counts attempts in Postgres, so the limit holds across every copy of the
 * server. Keys are hashed because they contain emails and IP addresses.
 */
export async function limit(sql: Sql, key: string, max: number, minutes: number) {
  const hash = createHash('sha256').update(key).digest('hex')
  const [r] = await sql`
    insert into attempts (key) values (${hash})
    on conflict (key) do update set
      count = case when attempts.since < now() - make_interval(mins => ${minutes}) then 1 else attempts.count + 1 end,
      since = case when attempts.since < now() - make_interval(mins => ${minutes}) then now() else attempts.since end
    returning count`
  if (r.count > max) throw new AppError(429, 'slow_down', `Too many attempts. Wait ${minutes} minutes and try again.`)
}
