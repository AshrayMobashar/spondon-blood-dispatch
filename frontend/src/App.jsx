import { Suspense } from 'react'
import { Routes, Route, Link } from 'react-router-dom'
import Ashray0 from './pages/Ashray0.jsx'
import Login from './pages/auth/Login.jsx'
import PatientSignup from './pages/auth/PatientSignup.jsx'
import { useT } from './lib/i18n.js'
import RouteBoundary from './components/ErrorBoundary.jsx'
import PageLoader from './components/PageLoader.jsx'
import { lazyPage } from './lib/lazyPage.js'

// Landing, login and the emergency request load with the app: they must open
// instantly, possibly on a weak connection. Everything else (admin, maps,
// leaderboard, donor tools) is fetched the first time it is visited.
const Ashray1 = lazyPage(() => import('./pages/Ashray1.jsx'))
const Ashray2 = lazyPage(() => import('./pages/Ashray2.jsx'))
const Register = lazyPage(() => import('./pages/auth/Register.jsx'))
const DonorSignup = lazyPage(() => import('./pages/auth/DonorSignup.jsx'))
const EligibilityEngine = lazyPage(() => import('./pages/donor/EligibilityEngine.jsx'))
const UpdateRecords = lazyPage(() => import('./pages/donor/UpdateRecords.jsx'))
const WeightValidation = lazyPage(() => import('./pages/donor/WeightValidation.jsx'))
const DoctorSlipOcr = lazyPage(() => import('./pages/patient/DoctorSlipOcr.jsx'))
const CbcTriage = lazyPage(() => import('./pages/patient/CbcTriage.jsx'))
const VarsityLeaderboard = lazyPage(() => import('./pages/leaderboard/VarsityLeaderboard.jsx'))
const LiveTracker = lazyPage(() => import('./pages/patient/LiveTracker.jsx'))
const EnRoute = lazyPage(() => import('./pages/donor/EnRoute.jsx'))
const DonorProfile = lazyPage(() => import('./pages/donor/DonorProfile.jsx'))
const GoldenDonor = lazyPage(() => import('./pages/donor/GoldenDonor.jsx'))
const IncomingRequests = lazyPage(() => import('./pages/donor/IncomingRequests.jsx'))
const RideBounties = lazyPage(() => import('./pages/donor/RideBounties.jsx'))
const Ashray3 = lazyPage(() => import('./pages/Ashray3.jsx'))
const GeoRipple = lazyPage(() => import('./pages/admin/GeoRipple.jsx'))
const PingLog = lazyPage(() => import('./pages/admin/PingLog.jsx'))
const RareBlood = lazyPage(() => import('./pages/admin/RareBlood.jsx'))
const Escalation = lazyPage(() => import('./pages/admin/Escalation.jsx'))
const AdminLogin = lazyPage(() => import('./pages/admin/AdminLogin.jsx'))
const AdminConsole = lazyPage(() => import('./pages/admin/AdminConsole.jsx'))

function App() {
  return (
    <RouteBoundary>
    <Suspense fallback={<PageLoader />}>
    <Routes>
      <Route path="/" element={<Ashray0 />} />

      {/* Auth */}
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Register />} />
      <Route path="/register/patient" element={<PatientSignup />} />
      <Route path="/register/donor" element={<DonorSignup />} />

      {/* Public — donors, patients and anyone else can read the board */}
      <Route path="/leaderboard" element={<VarsityLeaderboard />} />

      {/* Patient / Family */}
      <Route path="/patient/ocr" element={<DoctorSlipOcr />} />
      <Route path="/patient/cbc-triage" element={<CbcTriage />} />
      {/* Both accept the request id in the path or as ?request=… — a family
          following a push notification has one, a family arriving cold does not. */}
      <Route path="/patient/track" element={<LiveTracker />} />
      <Route path="/patient/track/:requestId" element={<LiveTracker />} />

      {/* Donor */}
      <Route path="/donor/sleep" element={<Ashray1 />} />
      <Route path="/donor/eligibility" element={<EligibilityEngine />} />
      <Route path="/donor/records" element={<UpdateRecords />} />
      <Route path="/donor/weight" element={<WeightValidation />} />
      <Route path="/donor/profile" element={<DonorProfile />} />
      <Route path="/donor/golden" element={<GoldenDonor />} />
      <Route path="/donor/requests" element={<IncomingRequests />} />
      <Route path="/donor/en-route" element={<EnRoute />} />
      <Route path="/donor/en-route/:requestId" element={<EnRoute />} />
      <Route path="/donor/bounties" element={<RideBounties />} />

      {/* Admin console (real backend + JWT) */}
      <Route path="/admin" element={<AdminConsole />} />
      <Route path="/admin/login" element={<AdminLogin />} />

      {/* Admin (mock demo pages) */}
      <Route path="/admin/dispatch" element={<GeoRipple />} />
      <Route path="/admin/concurrency" element={<Ashray2 />} />
      <Route path="/admin/pings" element={<PingLog />} />
      <Route path="/admin/rare-blood" element={<RareBlood />} />
      <Route path="/admin/escalation" element={<Escalation />} />

      {/* Legacy aliases */}
      <Route path="/ashray1" element={<Ashray1 />} />
      <Route path="/ashray2" element={<Ashray2 />} />
      <Route path="/ashray3" element={<Ashray3 />} />

      <Route path="*" element={<NotFound />} />
    </Routes>
    </Suspense>
    </RouteBoundary>
  )
}

function NotFound() {
  const t = useT()
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-ink text-white">
      <h1 className="text-2xl font-semibold">{t('notFound.title')}</h1>
      <Link to="/" className="text-primary underline">
        {t('notFound.home')}
      </Link>
    </div>
  )
}

export default App
