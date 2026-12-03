import {
  Home,
  LogIn,
  UserPlus,
  FileText,
  Moon,
  ShieldCheck,
  ClipboardEdit,
  Scale,
  Radio,
  Lock,
  Activity,
  Droplet,
  Siren,
  ActivitySquare,
  Trophy,
  Award,
  Navigation,
  PhoneCall,
  Inbox,
} from 'lucide-react'

/** Single source of truth for navigation. Route elements live in App.jsx.
 *  `key` is the translation key (src/locales); `label` is the English fallback. */
export const routeGroups = [
  {
    label: 'General',
    key: 'nav.group.general',
    items: [
      { to: '/', key: 'nav.home', label: 'Home / Landing', icon: Home },
      // Public: donors, patients and visitors all read the same board, so it
      // sits in General rather than under a role.
      { to: '/leaderboard', key: 'nav.leaderboard', label: 'View Leaderboard', icon: Trophy },
      { to: '/login', key: 'nav.login', label: 'Login', icon: LogIn },
      { to: '/register', key: 'nav.register', label: 'Register', icon: UserPlus },
    ],
  },
  {
    label: 'Patient / Family',
    key: 'nav.group.patient',
    color: 'primary',
    items: [
      { to: '/register/patient', key: 'nav.emergency', label: 'Emergency Request (no OTP)', icon: Siren },
      { to: '/patient/ocr', key: 'nav.ocr', label: "Doctor's Slip OCR", icon: FileText },
      { to: '/patient/cbc-triage', key: 'nav.cbc', label: 'CBC Report Triage', icon: ActivitySquare },
      { to: '/patient/track', key: 'nav.track', label: 'Live En-Route Tracker', icon: Navigation },
    ],
  },
  {
    label: 'Donor',
    key: 'nav.group.donor',
    color: 'donor',
    items: [
      { to: '/register/donor', key: 'nav.donorSignup', label: 'Donor Sign-up', icon: UserPlus },
      { to: '/donor/requests', key: 'nav.requests', label: 'Incoming Requests', icon: Inbox },
      { to: '/donor/sleep', key: 'nav.sleep', label: 'Sleep Mode Engine', icon: Moon },
      { to: '/donor/eligibility', key: 'nav.eligibility', label: 'Eligibility Cooldown', icon: ShieldCheck },
      { to: '/donor/records', key: 'nav.records', label: 'Update Records', icon: ClipboardEdit },
      { to: '/donor/weight', key: 'nav.weight', label: 'Weight Validation', icon: Scale },
      { to: '/donor/en-route', key: 'nav.enRoute', label: 'En-Route Sharing', icon: PhoneCall },
      { to: '/donor/bounties', key: 'nav.bounties', label: 'Ride Bounties', icon: Navigation },
      { to: '/donor/golden', key: 'nav.golden', label: 'Golden Donor Status', icon: Award },
    ],
  },
  {
    label: 'Admin / System',
    key: 'nav.group.admin',
    color: 'admin',
    items: [
      { to: '/admin', key: 'nav.admin', label: 'Admin Console (live)', icon: ShieldCheck },
      { to: '/admin/dispatch', key: 'nav.dispatch', label: 'Geo-Ripple Dispatch', icon: Radio },
      { to: '/admin/concurrency', key: 'nav.concurrency', label: 'Concurrency Lock', icon: Lock },
      { to: '/admin/pings', key: 'nav.pings', label: 'Ping Activity Log', icon: Activity },
      { to: '/admin/rare-blood', key: 'nav.rareBlood', label: 'Rare-Blood Override', icon: Droplet },
      { to: '/admin/escalation', key: 'nav.escalation', label: 'Escalation Protocol', icon: Siren },
    ],
  },
]
