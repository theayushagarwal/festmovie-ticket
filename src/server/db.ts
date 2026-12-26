import postgres from 'postgres'

export type Sql = postgres.Sql
export type Tx = postgres.TransactionSql

const store = globalThis as { __sql?: Sql }

export function db(): Sql {
  if (!store.__sql) {
    const url = process.env.DATABASE_URL
    if (!url) throw new Error('DATABASE_URL is not set')
    // prepare: false because Supabase's transaction pooler does not support
    // prepared statements.
    store.__sql = postgres(url, { prepare: false, max: 10, idle_timeout: 20,
      ssl: /@(localhost|127\.0\.0\.1)[:/]/.test(url) ? false : 'require', onnotice: () => {} })
  }
  return store.__sql
}
