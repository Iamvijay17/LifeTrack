// Regression guard: production bundles must never contain the insecure in-browser backend (local auth + localStorage DB)
// unless it was explicitly requested. Builds three variants into a temp dir and inspects the output. Run: npm run verify:bundles
import { execSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = mkdtempSync(join(tmpdir(), 'lt-bundles-'))
const MARKER = 'lifetrack-dev' // localStorage namespace used only by the local adapter / local auth
const ENGINE = 'application_history??=' // written only by the in-browser database engine (services/localCore.js), which demo mode uses too
let failed = 0

function build(name, env) {
  const out = join(root, name)
  execSync(`npx vite build --outDir ${out} --emptyOutDir`, {
    stdio: 'ignore',
    env: { ...process.env, VITE_SUPABASE_URL: '', VITE_SUPABASE_ANON_KEY: '', VITE_LOCAL_MODE: '', ...env },
  })
  const dir = join(out, 'assets')
  const text = (files) => files.map((f) => readFileSync(join(out, f), 'utf8')).join('\n')
  // What every page downloads: the entry and the frame of the app, from the list the page itself uses (scripts/first-load.js).
  const page = readFileSync(join(out, 'index.html'), 'utf8')
  const { files, entry, frame } = JSON.parse(page.match(/id="lt-preload">(.*?)<\/script>/s)[1])
  return {
    page,
    all: text(
      readdirSync(dir)
        .filter((f) => f.endsWith('.js'))
        .map((f) => join('assets', f)),
    ),
    first: text([entry, ...frame].map((i) => files[i])),
  }
}
const check = (name, ok) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  if (!ok) failed++
}

try {
  const none = build('none', {})
  check('production build WITHOUT credentials contains no local backend', !none.all.includes(MARKER))
  const sb = build('supabase', { VITE_SUPABASE_URL: 'https://abcdefgh.supabase.co', VITE_SUPABASE_ANON_KEY: 'eyJexample' })
  check('production build WITH Supabase credentials contains no local backend', !sb.all.includes(MARKER))
  check('…and talks to the configured Supabase project', sb.all.includes('abcdefgh.supabase.co'))
  check("…whose first screen does not wait for demo mode's database", sb.all.includes(ENGINE) && !sb.first.includes(ENGINE))
  check('…and which leaves out the unused client for file storage', !sb.all.includes('x-upsert'))
  check('…and which connects to it early', /rel="preconnect" href="https:\/\/abcdefgh\.supabase\.co" crossorigin/.test(sb.page))
  const local = build('local', { VITE_LOCAL_MODE: 'true' })
  check('explicit VITE_LOCAL_MODE=true build still includes the local backend (E2E needs it)', local.all.includes(MARKER))
} finally {
  rmSync(root, { recursive: true, force: true })
}
process.exit(failed ? 1 : 0)
