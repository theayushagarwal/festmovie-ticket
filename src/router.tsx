import { createRouter } from '@tanstack/react-router'
import { getGlobalStartContext } from '@tanstack/react-start'
import { routeTree } from './routeTree.gen'

export function getRouter() {
  const nonce = typeof document === 'undefined' ? getGlobalStartContext()?.nonce : undefined
  return createRouter({ routeTree, scrollRestoration: true, defaultPreload: 'intent', ssr: { nonce } })
}

declare module '@tanstack/react-router' {
  interface Register { router: ReturnType<typeof getRouter> }
}
