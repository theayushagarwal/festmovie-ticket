import { createRootRoute, HeadContent, Link, Outlet, Scripts } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { AccountMenu } from '../components/AccountMenu'
import { MeProvider, useMe } from '../lib/client'
import { EVENT } from '../lib/event'
import { logoSvg } from '../lib/logo'
import css from '../styles.css?url'

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      { title: `${EVENT.name} tickets` },
      { name: 'description', content: `Book one of ${EVENT.capacity} seats for ${EVENT.name}.` },
    ],
    links: [{ rel: 'stylesheet', href: css }, { rel: 'icon', type: 'image/svg+xml', href: logoSvg }],
  }),
  shellComponent: Shell,
  component: () => (
    <MeProvider>
      <a href="#main" className="btn sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-30">Skip to the page</a>
      <Header />
      <main id="main" tabIndex={-1} className="outline-none mx-auto max-w-6xl px-5"><Outlet /></main>
    </MeProvider>
  ),
  notFoundComponent: () => (
    <div className="py-16">
      <h1>There is no page here</h1>
      <p className="mt-4"><Link to="/seats" className="link">See the seats</Link></p>
    </div>
  ),
})

function Shell({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head><HeadContent /></head>
      <body>{children}<Scripts /></body>
    </html>
  )
}

const tab = 'py-2 underline-offset-4 hover:underline aria-[current=page]:text-signal'

function Header() {
  const { ready, me } = useMe()
  return (
    <header className="sticky top-0 z-20 border-b border-line bg-white">
      <div className="mx-auto flex min-h-16 max-w-6xl items-center gap-x-3 px-5 py-2 font-semibold sm:gap-x-6">
        <Link to="/" className="mr-auto text-lg font-bold tracking-tight">{EVENT.name}</Link>
        <nav aria-label="Main" className="flex items-center gap-x-3.5 sm:gap-x-6">
          {me?.role === 'organiser'
            ? <Link to="/organiser" className={tab}>Organiser</Link>
            : <Link to="/" className={tab}>Home</Link>}
          <Link to="/seats" className={tab}>Seats</Link>
          {ready && !me && <Link to="/login" className={tab}>Log in</Link>}
        </nav>
        <AccountMenu />
      </div>
    </header>
  )
}
