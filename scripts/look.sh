#!/usr/bin/env bash
# What a change does to the look of the web app. Takes the pictures of apps/web/e2e/visual.spec.js twice on this machine, first of another commit (main) and then of
# the code here, and lists the pages that differ. Used by ci.yml on pull requests; it builds the app twice, so it is no quick check for a laptop.
#   scripts/look.sh <commit>
# The list goes to standard output, one name a line; empty: everything looks the same. The pictures are in apps/web/test-results/look, three for each name: before,
# after and difference. It fails only when a picture could not be taken.
set -euo pipefail
cd "$(dirname "$0")/.."
here="$PWD"
# The in-browser backend, whatever apps/web/.env says.
export VITE_LOCAL_MODE=true VITE_SUPABASE_URL= VITE_SUPABASE_ANON_KEY=
if ! command -v pnpm > /dev/null; then
  pnpm() { npx --yes "$(node -p "require('$here/package.json').packageManager")" "$@"; }
fi

other="$(mktemp -d)/look-other"
baseline="$here/apps/web/e2e/visual.spec.js-snapshots"
results="$here/apps/web/test-results"
report="$(dirname "$other")/report.json"
git worktree add --quiet --detach "$other" "$1" >&2
server=""
finish() {
  [ -z "$server" ] || kill "$server" 2> /dev/null || true
  git -C "$here" worktree remove --force "$other" || true
  rm -rf "$baseline"
}
trap finish EXIT

(cd "$other" && pnpm install --frozen-lockfile) >&2
for at in "$other" "$here"; do (cd "$at" && pnpm --filter @lifetrack/web build) >&2; done

# The pictures are always taken with the spec that is here, whichever app is served. Playwright uses the server it finds on its port.
pictures() { # <folder of the app> <options for Playwright>
  local result=0
  (cd "$1/apps/web" && exec ./node_modules/.bin/vite preview --port 4173 --strictPort) > /dev/null 2>&1 &
  server=$!
  curl -sf --retry 60 --retry-delay 1 --retry-all-errors http://localhost:4173 > /dev/null
  kill -0 "$server" # another server on the port would be photographed instead
  (cd "$here/apps/web" && PLAYWRIGHT_JSON_OUTPUT_FILE="$report" ./node_modules/.bin/playwright test --project=visual --workers=3 --retries=0 --reporter=list,json "${@:2}") >&2 || result=$?
  kill "$server"
  wait "$server" 2> /dev/null || true
  server=""
  return $result
}
rm -rf "$baseline" "$results"
pictures "$other" --update-snapshots=all || { echo "The pictures of $1 could not be taken: see the output above." >&2; exit 1; }
echo "$(find "$baseline" -name '*.png' | wc -l) pictures of $1. The same picture under two names (a page that did not open?): $(find "$baseline" -name '*.png' -exec git hash-object {} + | sort | uniq -d | wc -l)" >&2
pictures "$here" --update-snapshots=none --repeat-each=4 && exit 0

# A picture that differs leaves before, after and difference; a page that never stood still also leaves "previous". Every other error is a test that broke.
node - "$report" "$results/look" << 'JS'
const { copyFileSync, mkdirSync, readFileSync } = require('node:fs')
const [report, folder] = process.argv.slice(2)
const tests = (suite) => [...(suite.specs ?? []).flatMap((s) => s.tests), ...(suite.suites ?? []).flatMap(tests)]
const { errors, suites } = JSON.parse(readFileSync(report, 'utf8'))
const changed = []
let broken = errors.length
mkdirSync(folder, { recursive: true })
for (const { errors, attachments } of suites.flatMap(tests).flatMap((t) => t.results)) {
  const file = Object.fromEntries(attachments.map((a) => [a.name, a.path]))
  const names = Object.keys(file)
    .filter((n) => n.endsWith('-diff.png'))
    .map((n) => n.slice(0, -'-diff.png'.length))
    .filter((n) => !file[`${n}-previous.png`])
  broken += errors.length - names.length
  for (const name of names) {
    changed.push(name)
    { // DEBUG
      const { PNG } = require(process.cwd() + '/node_modules/.pnpm/node_modules/playwright-core/lib/utilsBundle')
      const [a, b] = ['expected', 'actual'].map((k) => PNG.sync.read(readFileSync(file[`${name}-${k}.png`])))
      const rows = {}
      for (let y = 0; y < a.height; y++) for (let x = 0; x < a.width; x++) { const i = (y * a.width + x) * 4; if (a.data[i] !== b.data[i] || a.data[i + 1] !== b.data[i + 1] || a.data[i + 2] !== b.data[i + 2]) { const r = (rows[Math.floor(y / 20) * 20] ??= [x, x, 0, [...a.data.slice(i, i + 3)] + ' > ' + [...b.data.slice(i, i + 3)]]); r[0] = Math.min(r[0], x); r[1] = Math.max(r[1], x); r[2]++ } }
      console.error('DEBUG', name, JSON.stringify(rows))
    }
    for (const [from, to] of [['expected', '1-before'], ['actual', '2-after'], ['diff', '3-difference']])
      copyFileSync(file[`${name}-${from}.png`], `${folder}/${name}-${to}.png`)
  }
}
if (changed.length) console.log(changed.sort().join('\n'))
if (broken || !changed.length) {
  console.error('Not every picture could be taken: see the output above.')
  process.exit(1)
}
JS
