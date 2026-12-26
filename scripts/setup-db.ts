import { readFileSync } from 'node:fs'
import { db } from '../src/server/db.ts'

await db().unsafe(readFileSync('db/schema.sql', 'utf8'))
const [r] = await db()`select count(*)::int as seats from seats`
console.log(`Database ready with ${r.seats} seats.`)
await db().end()
