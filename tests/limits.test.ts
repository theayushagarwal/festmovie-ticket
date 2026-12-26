import { expect, test } from 'vitest'
import { securityHeaders } from '../src/server/headers.ts'

test('pages only run scripts we allow, and cannot be put inside another site', () => {
  process.env.NODE_ENV = 'production'
  const h = securityHeaders('abc')
  process.env.NODE_ENV = 'test'
  const scripts = h['content-security-policy'].split('; ').find((d) => d.startsWith('script-src'))!
  expect(scripts).toContain("'nonce-abc'")
  expect(scripts).not.toContain('unsafe-inline')
  expect(h['content-security-policy']).toContain("frame-ancestors 'none'")
  expect(h['x-content-type-options']).toBe('nosniff')
})
