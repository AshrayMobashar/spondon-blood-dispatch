import { Component } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { Home, RotateCw, TriangleAlert } from 'lucide-react'
import { LangContext, translate } from '../lib/i18n.js'

/**
 * Last line of defence for a render crash.
 *
 * Without it, one page throwing during render unmounts the whole app and the
 * user is left on a blank dark screen with no way forward. Here they get an
 * explanation in their language and three ways out. Errors in event handlers
 * and fetches never reach a boundary; pages handle those themselves.
 *
 * Wrapped per route (see `RouteBoundary`), so moving to another page clears the
 * error instead of the crash screen following the user around.
 */
class ErrorBoundary extends Component {
  static contextType = LangContext

  state = { error: null }

  static getDerivedStateFromError(error) {
    return { error }
  }

  componentDidCatch(error, info) {
    // Visible in the browser console for whoever is debugging.
    console.error('[Spondon] page crashed:', error, info?.componentStack)
  }

  reset = () => this.setState({ error: null })

  render() {
    if (!this.state.error) return this.props.children
    const t = (k) => translate(this.context?.lang ?? 'en', k)
    return (
      <div className="flex min-h-screen items-center justify-center bg-ink px-4 text-white">
        <div role="alert" className="w-full max-w-md rounded-2xl border border-line bg-card p-8 text-center">
          <span className="mx-auto grid size-14 place-items-center rounded-2xl bg-warning/10 ring-1 ring-warning/20">
            <TriangleAlert className="size-6 text-warning" />
          </span>
          <h1 className="mt-4 text-xl font-bold">{t('crash.title')}</h1>
          <p className="mt-2 text-sm leading-relaxed text-text-faint">{t('crash.body')}</p>
          <div className="mt-6 grid gap-2.5 sm:grid-cols-2">
            <button
              type="button"
              onClick={this.reset}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-white hover:bg-primary/90"
            >
              <RotateCw className="size-4" /> {t('crash.retry')}
            </button>
            <Link
              to="/"
              onClick={this.reset}
              className="inline-flex items-center justify-center gap-2 rounded-lg border border-line px-4 py-2.5 text-sm font-semibold text-text-muted hover:text-white"
            >
              <Home className="size-4" /> {t('crash.home')}
            </Link>
          </div>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-4 text-xs text-text-faint underline-offset-2 hover:text-white hover:underline"
          >
            {t('crash.reload')}
          </button>
          <p className="mt-5 text-[11px] text-text-faint">{t('crash.emergency')}</p>
          <Link to="/register/patient" onClick={this.reset} className="mt-1 inline-block text-xs font-semibold text-primary hover:underline">
            {t('crash.emergencyLink')}
          </Link>
        </div>
      </div>
    )
  }
}

/** One boundary per page, re-created on navigation so an error never outlives
 *  the page that threw it. */
export default function RouteBoundary({ children }) {
  const { pathname } = useLocation()
  return <ErrorBoundary key={pathname}>{children}</ErrorBoundary>
}
