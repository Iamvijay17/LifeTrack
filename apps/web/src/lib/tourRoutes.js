/** The guided tours: what each is called and the page it runs on. Its steps are in tours.js, which the page does not wait for. */
export const TOUR_ROUTES = [
  { key: 'dashboard', label: 'Dashboard', route: '/' },
  { key: 'learning', label: 'Career & Learning', route: '/learning' },
  { key: 'fitness', label: 'Fitness', route: '/fitness' },
  { key: 'finance', label: 'Finance', route: '/finance' },
  { key: 'calendar', label: 'Calendar', route: '/calendar' },
  { key: 'settings', label: 'Settings', route: '/settings' },
]

export const tourForRoute = (pathname) => TOUR_ROUTES.find((t) => t.route === pathname)
