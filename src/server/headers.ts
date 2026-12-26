export function securityHeaders(nonce: string): Record<string, string> {
  const headers: Record<string, string> = {
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'strict-origin-when-cross-origin',
    'permissions-policy': 'camera=(self), microphone=(), geolocation=()',
    'cross-origin-opener-policy': 'same-origin-allow-popups', // some banks open a popup during payment
  }
  // The dev server injects its own scripts, so these two are for real builds.
  if (process.env.NODE_ENV === 'production') {
    headers['strict-transport-security'] = 'max-age=31536000'
    headers['content-security-policy'] = [
      "default-src 'self'",
      `script-src 'self' 'nonce-${nonce}' https://checkout.razorpay.com`,
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: https://*.razorpay.com",
      "connect-src 'self' https://*.razorpay.com",
      'frame-src https://*.razorpay.com',
      "worker-src 'self' blob:",
      "font-src 'self'", "object-src 'none'", "base-uri 'none'", "form-action 'self' https://*.razorpay.com", "frame-ancestors 'none'",
    ].join('; ')
  }
  return headers
}
