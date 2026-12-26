import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { AppError } from './errors.ts'

export type GatewayPayment = { id: string; orderId: string; amountPaise: number; status: string; refundedPaise: number }

export interface Gateway {
  keyId: string
  createOrder(amountPaise: number, bookingId: string): Promise<string>
  orderPayments(orderId: string): Promise<GatewayPayment[]>
  getPayment(id: string): Promise<GatewayPayment>
  capture(id: string, amountPaise: number): Promise<GatewayPayment>
  refund(id: string, amountPaise: number): Promise<void>
  validCheckout(orderId: string, paymentId: string, signature: string): boolean
}

export function signatureMatches(secret: string, body: string, signature: string) {
  const expected = Buffer.from(createHmac('sha256', secret).update(body).digest('hex'))
  const given = Buffer.from(signature)
  return expected.length === given.length && timingSafeEqual(expected, given)
}

function razorpay(keyId: string, secret: string): Gateway {
  const call = async (path: string, body?: unknown) => {
    const res = await fetch(`https://api.razorpay.com/v1${path}`, {
      method: body ? 'POST' : 'GET',
      headers: {
        authorization: `Basic ${Buffer.from(`${keyId}:${secret}`).toString('base64')}`,
        'content-type': 'application/json',
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(10_000),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
      console.error('Razorpay error', path, res.status, data?.error?.description)
      throw new AppError(502, 'payment_provider', 'Razorpay is not responding properly. Try again in a moment.')
    }
    return data
  }
  const toPayment = (p: any): GatewayPayment => ({
    id: p.id, orderId: p.order_id, amountPaise: p.amount, status: p.status, refundedPaise: p.amount_refunded ?? 0,
  })
  return {
    keyId,
    createOrder: async (amount, bookingId) => (await call('/orders', { amount, currency: 'INR', receipt: bookingId })).id,
    orderPayments: async (id) => (await call(`/orders/${encodeURIComponent(id)}/payments`)).items.map(toPayment),
    getPayment: async (id) => toPayment(await call(`/payments/${encodeURIComponent(id)}`)),
    capture: async (id, amount) => toPayment(await call(`/payments/${encodeURIComponent(id)}/capture`, { amount, currency: 'INR' })),
    refund: async (id, amount) => void (await call(`/payments/${encodeURIComponent(id)}/refund`, { amount })),
    validCheckout: (o, p, sig) => signatureMatches(secret, `${o}|${p}`, sig),
  }
}

/** Stand-in for Razorpay in tests and local development. */
export class FakeGateway implements Gateway {
  keyId = 'fake'
  secret = 'fake-secret'
  payments = new Map<string, GatewayPayment>()
  refundsFail = false
  async createOrder() { return `order_${randomBytes(8).toString('hex')}` }
  pay(orderId: string, amountPaise: number, status = 'captured') {
    const p = { id: `pay_${randomBytes(8).toString('hex')}`, orderId, amountPaise, status, refundedPaise: 0 }
    this.payments.set(p.id, p)
    return { ...p, signature: createHmac('sha256', this.secret).update(`${orderId}|${p.id}`).digest('hex') }
  }
  async orderPayments(orderId: string) { return [...this.payments.values()].filter((p) => p.orderId === orderId) }
  async getPayment(id: string) {
    const p = this.payments.get(id)
    if (!p) throw new AppError(502, 'payment_provider', 'Unknown payment.')
    return p
  }
  async capture(id: string) { const p = await this.getPayment(id); p.status = 'captured'; return p }
  async refund(id: string, amount: number) {
    if (this.refundsFail) throw new AppError(502, 'payment_provider', 'Refund failed.')
    const p = await this.getPayment(id)
    if (p.refundedPaise + amount > p.amountPaise) throw new Error('refunded more than was paid')
    p.refundedPaise += amount
  }
  validCheckout(o: string, p: string, sig: string) { return signatureMatches(this.secret, `${o}|${p}`, sig) }
}

const store = globalThis as { __fakeGateway?: FakeGateway }

export function gateway(): Gateway {
  if (process.env.PAYMENTS === 'fake') {
    if (process.env.NODE_ENV === 'production') throw new Error('PAYMENTS=fake is not allowed in production')
    return (store.__fakeGateway ??= new FakeGateway())
  }
  const { RAZORPAY_KEY_ID: id, RAZORPAY_KEY_SECRET: secret } = process.env
  if (!id || !secret) throw new Error('Razorpay keys are not set')
  if (!id.startsWith('rzp_test_')) throw new Error('Only Razorpay Test Mode keys are allowed')
  return razorpay(id, secret)
}
