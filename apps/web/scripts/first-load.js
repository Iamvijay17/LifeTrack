import { resolve } from 'node:path'
import { URL } from 'node:url'

// What makes the first screen arrive sooner on a slow phone. Used by vite.config.js; the reasons and the numbers are in docs/PERFORMANCE.md.

/**
 * Importing one of these only defines functions. Told so, the bundler can leave out what nobody uses.
 * The shared packages: `@lifetrack/data` re-exports everything, and without this all of it (automation, insights, challenges...) was in the first download.
 * The in-browser database: production uses it for demo mode only, and without this it was in the frame of every page.
 */
export const onlyDefinitions = [
  { test: /[\\/]packages[\\/](core|data|utils|constants|schemas)[\\/]src[\\/]/, sideEffects: false },
  { test: /[\\/]src[\\/]services[\\/]local(Adapter|Core)\.js$/, sideEffects: false },
]

const SHELL = 'src/components/layout/AppShell.jsx'
const MOTION = 'src/components/motion/features.js'

// Not followed when looking for what the frame needs. The first ones re-export far more than any one importer uses: the whole library would land in the frame.
// The in-browser database is part of the entry in a build that uses it; in the others only demo mode does, and its engine belongs into that file.
const NOT_FOLLOWED =
  /[\\/]node_modules[\\/](?:lucide-react|motion|framer-motion|motion-dom)[\\/]|[\\/]packages[\\/]data[\\/]src[\\/]index\.js$|[\\/]services[\\/]localAdapter\.js$/
const ICON = /[\\/]lucide-react[\\/]dist[\\/]esm[\\/]icons[\\/]/

/** Every module that has to be there before `source` can run (its imports, theirs, and so on), without what is loaded on demand. */
function neededBy(source, ctx) {
  const start = resolve(import.meta.dirname, '..', source)
  const seen = new Set()
  const todo = [start]
  while (todo.length) {
    const id = todo.pop()
    if (seen.has(id)) continue
    seen.add(id)
    if (!NOT_FOLLOWED.test(id)) todo.push(...(ctx.getModuleInfo(id)?.importedIds ?? []))
  }
  return seen
}

/**
 * Left alone, the bundler makes a file for every piece of code that two pages share: about eighty requests for the first screen, most of them for one icon or
 * one hook. Here the entry is one file, the app's frame (what every signed-in page has around it) is one, and the icons that several pages use are one. The
 * rest is still split by who uses it, so that no page downloads the chart library for a small helper that happens to sit next to it.
 */
export function codeSplitting() {
  let frame
  return {
    groups: [
      { name: 'entry', tags: ['$initial'] },
      { name: 'icons', test: ICON, minShareCount: 2, includeDependenciesRecursively: false },
      {
        name: (id, ctx) => {
          frame ??= neededBy(SHELL, ctx)
          return frame.has(id) && !NOT_FOLLOWED.test(id) ? 'frame' : null
        },
        includeDependenciesRecursively: false,
      },
    ],
  }
}

/** The page behind each address, for the preloads below. tests/firstLoad.test.js compares this with the routes in App.jsx. */
export const PAGE_FILES = {
  '/': 'overview/OverviewPage',
  '/today': 'today/TodayPage',
  '/search': 'search/SearchPage',
  '/planner': 'planner/PlannerPage',
  '/calendar': 'calendar/CalendarPage',
  '/recovery': 'recovery/RecoveryPage',
  '/learning': 'learning/LearningPage',
  '/jobs': 'jobs/JobsPage',
  '/fitness': 'fitness/FitnessPage',
  '/health': 'health/HealthPage',
  '/nutrition': 'nutrition/NutritionPage',
  '/finance': 'finance/FinancePage',
  '/habits': 'habits/HabitsPage',
  '/challenges': 'challenges/ChallengesPage',
  '/insights': 'insights/InsightsPage',
  '/analytics': 'analytics/AnalyticsPage',
  '/focus': 'focus/FocusPage',
  '/time': 'time/TimeAuditPage',
  '/notes': 'notes/NotesPage',
  '/goals': 'goals/GoalsPage',
  '/reports': 'reports/ReportsPage',
  '/notifications': 'notifications/NotificationsPage',
  '/settings': 'settings/SettingsPage',
}

/** The parts of the app's frame that come after the first paint. src/lib/arrived.js downloads these lists, see there. */
const LATER = { background: 'src/components/layout/AfterFirstPaint.jsx', banner: 'src/features/smart/GlobalBanner.jsx' }

/** Every file a chunk needs before it can run: itself, what it imports, and their styles. */
function closure(bundle, chunk) {
  const seen = new Set()
  const add = (name) => {
    if (seen.has(name) || !bundle[name]) return
    seen.add(name)
    bundle[name].viteMetadata?.importedCss.forEach((css) => seen.add(css))
    bundle[name].imports?.forEach(add)
  }
  add(chunk.fileName)
  return seen
}

function filesOf(bundle, source) {
  const isIt = (id) => id?.replaceAll('\\', '/').endsWith(`/${source}`)
  const chunks = Object.values(bundle).filter((c) => c.type === 'chunk')
  // A file that others also import from does not "start" at the module, but holds it.
  const chunk = chunks.find((c) => isIt(c.facadeModuleId)) ?? chunks.find((c) => !c.isEntry && c.moduleIds?.some(isIt))
  if (!chunk) throw new Error(`first-load.js: no file of the build holds ${source}. Was it moved, or is it no longer loaded on demand?`)
  return closure(bundle, chunk)
}

/**
 * What public/theme-init.js asks for, as indexes into `files`: the `entry`, the `frame` around every page, the `motion` engine (nothing fades in before it
 * is here) and what each address needs on top of these. `later` is not asked for there: it is for the parts that load after the first paint.
 */
export function preloadTable(bundle) {
  const files = []
  const listed = new Set()
  // Each file is listed once, by the first who needs it.
  const indexes = (names, keep) =>
    [...names]
      .filter((name) => !listed.has(name))
      .map((name) => {
        if (keep) listed.add(name)
        if (!files.includes(name)) files.push(name)
        return files.indexOf(name)
      })
  const entry = Object.values(bundle).find((c) => c.type === 'chunk' && c.isEntry)
  closure(bundle, entry).forEach((name) => listed.add(name)) // index.html asks for these itself
  files.push(entry.fileName)
  const frame = indexes(filesOf(bundle, SHELL), true)
  const motion = indexes(filesOf(bundle, MOTION), true)
  const pages = Object.fromEntries(
    Object.entries(PAGE_FILES).map(([path, file]) => [path, indexes(filesOf(bundle, `src/features/${file}.jsx`))]),
  )
  const later = Object.fromEntries(Object.entries(LATER).map(([part, source]) => [part, indexes(filesOf(bundle, source))]))
  return { files, entry: 0, frame, motion, pages, later }
}

/**
 * Without this the browser learns about the app's frame only after the entry has been downloaded and run, and about the page only after the frame has:
 * three downloads one after the other. The table goes into index.html as data (the security policy allows no inline script), and public/theme-init.js
 * asks for the right files at once, when someone is signed in.
 * `server` is the address of the database, or null. Before its first answer about the sign-in and the lock nothing is shown, and before the first question
 * comes a connection (name, TCP, TLS: about three round trips). The browser makes it while the scripts are on their way.
 */
export const routePreload = (server) => ({
  name: 'lifetrack:route-preload',
  apply: 'build',
  transformIndexHtml: {
    order: 'post',
    handler(html, { bundle }) {
      if (!bundle) return html
      const json = JSON.stringify(preloadTable(bundle)).replaceAll('<', '\\u003c')
      const connect = server ? `<link rel="preconnect" href="${new URL(server).origin}" crossorigin />\n    ` : ''
      // Before theme-init.js, which reads the table and is waited for.
      return html.replace(
        '<script src="/theme-init.js">',
        `${connect}<script type="application/json" id="lt-preload">${json}</script>\n    $&`,
      )
    },
  },
})
