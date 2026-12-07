import { NavLink } from 'react-router-dom'
import { X, LogOut, Lock } from 'lucide-react'
import { routeGroups } from '../routes.js'
import { accents } from './accents.js'
import { getUser, getAdmin, getUserToken, getToken } from '../lib/api.js'
import { useT } from '../lib/i18n.js'

function readJwtRole(token) {
  try {
    const base64Url = token.split('.')[1]
    const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/')
    const jsonPayload = decodeURIComponent(
      window.atob(base64).split('').map(function(c) {
        return '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2)
      }).join('')
    )
    return JSON.parse(jsonPayload).role ?? null
  } catch (e) {
    console.error('Failed to parse JWT', e)
    return null
  }
}

function getRole() {
  // A signed-in patient or donor wins over a leftover admin token: logging in
  // as a user does not clear an older admin session, and the top bar already
  // shows the user, so the menu must agree with it.
  const user = getUser()
  if (user?.role) return user.role
  const userToken = getUserToken()
  if (userToken) {
    const role = readJwtRole(userToken)
    if (role) return role
  }

  if (getAdmin()?.role || getToken()) return 'admin'
  return 'guest'
}

const PATIENT_GROUP = 'Patient / Family'
const DONOR_GROUP = 'Donor'
const ADMIN_GROUP = 'Admin / System'

/** Which group a role may not open. Shown in the menu, but greyed out. */
function lockedGroupFor(role) {
  if (role === 'patient') return DONOR_GROUP
  if (role === 'donor') return PATIENT_GROUP
  return null
}

/** `extra`: the page's top-bar actions, shown here on phones only, where the
 *  top bar hides them for lack of room. */
export default function SiteMenu({ open, onClose, extra }) {
  const role = getRole()
  const t = useT()

  const lockedGroup = lockedGroupFor(role)

  const filteredGroups = routeGroups.map(group => {
    // Admin tools stay hidden from everyone who is not an admin.
    if (group.label === ADMIN_GROUP && role !== 'admin') return null

    const items = group.items.filter(item => {
      // Hide auth items when logged in
      if (role !== 'guest' && ['/login', '/register', '/register/patient', '/register/donor'].includes(item.to)) {
        return false
      }
      return true
    })

    if (items.length === 0) return null

    return { ...group, items, locked: group.label === lockedGroup }
  }).filter(Boolean)

  const lockedHint =
    role === 'patient'
      ? 'Donor tools: sign in with a donor account to use these'
      : 'Patient tools: sign in with a patient account to use these'

  return (
    <>
      {/* Backdrop */}
      <div
        onClick={onClose}
        className={`fixed inset-0 z-50 bg-black/60 transition-opacity ${
          open ? 'opacity-100' : 'pointer-events-none opacity-0'
        }`}
      />
      {/* Drawer */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-[300px] max-w-[85vw] flex-col overflow-y-auto border-r border-line bg-ink transition-transform ${
          open ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex items-center justify-between border-b border-line px-5 py-4">
          <span className="text-sm font-bold text-white">{t('common.navigate')}</span>
          <button
            type="button"
            onClick={onClose}
            className="grid size-8 place-items-center rounded-lg border border-line text-text-muted hover:text-white"
            aria-label={t('common.closeMenu')}
          >
            <X className="size-4" />
          </button>
        </div>

        {extra && (
          <div className="flex flex-wrap items-center gap-2 border-b border-line p-5 sm:hidden">
            {extra}
          </div>
        )}

        <nav className="flex-1 space-y-6 p-5">
          {filteredGroups.map((group) => {
            const a = accents[group.color ?? 'primary']
            return (
              <div key={group.label}>
                <p className={`mb-2 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide ${
                  group.locked ? 'text-text-faint' : group.color ? a.text : 'text-text-faint'
                }`}>
                  {group.key ? t(group.key) : group.label}
                  {group.locked && <Lock className="size-3" aria-label="Locked" />}
                </p>
                <ul className="space-y-1">
                  {group.items.map(({ to, key, label, icon: Icon }) => (
                    <li key={to}>
                      {group.locked ? (
                        <div
                          aria-disabled="true"
                          title={lockedHint}
                          className="flex cursor-not-allowed select-none items-center gap-3 rounded-lg px-3 py-2 text-[13px] text-text-faint opacity-50"
                        >
                          <Icon className="size-4 shrink-0" />
                          <span className="flex-1">{key ? t(key) : label}</span>
                          <Lock className="size-3.5 shrink-0" />
                        </div>
                      ) : (
                        <NavLink
                          to={to}
                          end={to === '/'}
                          onClick={onClose}
                          className={({ isActive }) =>
                            `flex items-center gap-3 rounded-lg px-3 py-2 text-[13px] transition-colors ${
                              isActive
                                ? 'bg-card text-white'
                                : 'text-text-muted hover:bg-card hover:text-white'
                            }`
                          }
                        >
                          <Icon className="size-4 shrink-0" />
                          {key ? t(key) : label}
                        </NavLink>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )
          })}
        </nav>

        {/* Logout button */}
        <div className="border-t border-line p-5">
          <button
            type="button"
            onClick={() => {
              window.localStorage.removeItem('spondon_user_token')
              window.localStorage.removeItem('spondon_user')
              window.localStorage.removeItem('spondon_admin_token')
              window.localStorage.removeItem('spondon_admin')
              window.location.href = '/login'
            }}
            className="flex w-full items-center gap-3 rounded-lg border border-primary/20 bg-primary/10 px-3 py-2.5 text-[13px] font-semibold text-primary transition-colors hover:bg-primary/20"
          >
            <LogOut className="size-4 shrink-0" />
            {t('common.logout')}
          </button>
        </div>
      </aside>
    </>
  )
}
