import { createMiddleware, createStart } from '@tanstack/react-start'
import { randomBytes } from 'node:crypto'
import { securityHeaders } from './server/headers.ts'

// Every page gets a fresh nonce. Only scripts carrying it, our own files and
// Razorpay's checkout may run, so injected scripts are blocked.
const secure = createMiddleware().server(async ({ next }) => {
  const nonce = randomBytes(16).toString('base64')
  const result = await next({ context: { nonce } })
  for (const [k, v] of Object.entries(securityHeaders(nonce))) result.response.headers.set(k, v)
  return result
})

export const startInstance = createStart(() => ({ requestMiddleware: [secure] }))
