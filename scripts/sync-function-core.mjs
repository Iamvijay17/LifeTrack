// Copies the shared reminder rules into the Edge Function's folder so Deno uses the SAME code as the apps.
// Run: node scripts/sync-function-core.mjs   (a test fails if the copies are stale)
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve, basename } from 'node:path'

const ROOT = new URL('../', import.meta.url).pathname // resolve from the repo root so it works from any directory
const HEADER = (src) => `// GENERATED from ${src} by scripts/sync-function-core.mjs — do not edit; change the source and re-run the script.\n`
const FILES = [
  ['packages/core/src/reminders.js', 'supabase/functions/_shared/reminders.js'],
  ['packages/core/src/notifications.js', 'supabase/functions/_shared/notifications.js'],
  ['packages/core/src/logNudge.js', 'supabase/functions/_shared/logNudge.js'],
  ['packages/utils/src/dates.ts', 'supabase/functions/_shared/dates.ts'],
  ['packages/core/src/webauthn.js', 'supabase/functions/_shared/webauthn.js'],
  ['packages/core/src/devicekey.js', 'supabase/functions/_shared/devicekey.js'],
]

// ---- the routine automation job (supabase/functions/run-automations): the SAME executor, rules and report builders the apps use.
// Their imports are written for a bundler (`./goals`, `@lifetrack/core/automation`); Deno wants real file names, so each copy gets its imports
// rewritten, and everything lands flat in _shared/auto/. The people-facing code is never edited there: change the source and re-run this script.
// send-reminders takes the calendar alert rules (calendarAlerts.js and what it imports) from the same folder.
const AUTO_ENTRIES = ['packages/data/src/serverAutomation.js', 'packages/data/src/serverDb.js', 'packages/core/src/calendarAlerts.js']
const AUTO_DIR = 'supabase/functions/_shared/auto/'
const AUTO_RENAME = { 'packages/data/src/automation.js': 'executor.js' } // core/automation.js already owns that name
const destName = (rel) => AUTO_RENAME[rel] ?? basename(rel)
const pkgFile = (spec) => {
  const m = /^@lifetrack\/(core|data)\/(.+)$/.exec(spec)
  return m ? `packages/${m[1]}/src/${m[2]}.js` : null
}
const IMPORT = /(\bfrom\s+|\bimport\s+)(['"])([^'"]+)\2/g
function resolveImport(fromRel, spec) {
  if (spec.startsWith('.')) {
    const base = resolve(ROOT + dirname(fromRel), spec)
    const hit = [base, base + '.js', base + '.ts'].find((f) => /\.(js|ts)$/.test(f) && existsSync(f))
    return hit ? hit.slice(ROOT.length) : null
  }
  return pkgFile(spec)
}
/** Every source file the job needs, found by following imports from the entries (the utils package is copied whole, see below). */
function autoClosure() {
  const seen = new Set()
  const visit = (rel) => {
    if (seen.has(rel)) return
    seen.add(rel)
    for (const m of readFileSync(ROOT + rel, 'utf8').matchAll(IMPORT)) {
      const t = resolveImport(rel, m[3])
      if (t) visit(t)
    }
  }
  AUTO_ENTRIES.forEach(visit)
  return [...seen].sort()
}
const rewrite = (rel, text) =>
  text.replace(IMPORT, (all, kw, q, spec) => {
    const target = resolveImport(rel, spec)
    return target ? `${kw}${q}./${destName(target)}${q}` : all
  })
function autoFiles() {
  const out = autoClosure().map((rel) => [AUTO_DIR + destName(rel), HEADER(rel) + rewrite(rel, readFileSync(ROOT + rel, 'utf8'))])
  // @lifetrack/utils is a whole package (dates, money, ids...): copy it, with its own imports pointed at real files.
  for (const f of readdirSync(ROOT + 'packages/utils/src').filter((n) => n.endsWith('.ts')).sort()) {
    const text = readFileSync(ROOT + 'packages/utils/src/' + f, 'utf8').replace(/(\bfrom\s+)(['"])(\.\/[^'"]+)\2/g, (all, kw, q, spec) => `${kw}${q}${spec}.ts${q}`)
    out.push([`supabase/functions/_shared/utils/${f}`, HEADER('packages/utils/src/' + f) + text])
  }
  return out
}

export const expected = () => [...FILES.map(([from, to]) => [to, HEADER(from) + readFileSync(ROOT + from, 'utf8')]), ...autoFiles()]
if (process.argv[1].endsWith('sync-function-core.mjs')) {
  for (const dir of [AUTO_DIR, 'supabase/functions/_shared/utils/']) mkdirSync(ROOT + dir, { recursive: true })
  for (const [to, content] of expected()) { writeFileSync(ROOT + to, content); console.log('wrote', to) }
}
