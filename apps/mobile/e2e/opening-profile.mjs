// TEMPORARY: which modules cost time while the app opens.  patch <app> <ids file> | read <ids file>
import { appendFileSync, globSync, readFileSync, writeFileSync } from 'node:fs'
const [, , mode, a, b] = process.argv
if (mode === 'patch') {
  for (const f of globSync('node_modules/.pnpm/metro-runtime@*/node_modules/metro-runtime/src/polyfills/require.js')) {
    const t = readFileSync(f, 'utf8')
    if (t.includes('__mods')) continue
    const now = '(global.nativePerformanceNow ? global.nativePerformanceNow() : Date.now())'
    let n = t.replace('    factory(\n      global,', `    const P = global.__mods || (global.__mods = { cur: null, all: [], zero: ${now} });
    const me = { child: 0 }, up = P.cur, t0 = ${now};
    P.cur = me;
    factory(\n      global,`).replace('      dependencyMap,\n    );\n', `      dependencyMap,\n    );
    const total = ${now} - t0; P.cur = up; if (up) up.child += total;
    P.all.push([moduleId, total - me.child, total, t0 - P.zero]);\n`)
    if (n === t) throw new Error('no place in ' + f)
    writeFileSync(f, n)
  }
  appendFileSync(`${a}/metro.config.js`, `
{ const fs = require('fs'); fs.writeFileSync(${JSON.stringify(b)}, '')
  module.exports.serializer.createModuleIdFactory = () => { const m = new Map(); return (p) => { let id = m.get(p); if (id === undefined) { id = m.size; m.set(p, id); fs.appendFileSync(${JSON.stringify(b)}, id + ' ' + p + '\\n') } return id } } }
`)
  const home = `${a}/app/(app)/(tabs)/index.tsx`
  writeFileSync(home, readFileSync(home, 'utf8').replace("useEffect(() => { said('home') }, [])", `useEffect(() => { said('home') }, [])
  useEffect(() => { if (loading) return; setTimeout(() => { const all = (globalThis as any).__mods.all as number[][]; for (let i = 0; i < all.length; i += 80) console.info('[mods] ' + all.slice(i, i + 80).map((x) => x[0] + ':' + x.slice(1).map((n) => n!.toFixed(2)).join(':')).join(' ')) }, 1500) }, [loading])`))
  const edit = (file, was, now) => { const f = `${a}/${file}`, t = readFileSync(f, 'utf8'); if (!t.includes(was)) throw new Error(`${file}: no ${was}`); writeFileSync(f, t.replace(was, () => now)) }
  const log = (what) => `console.info('[step] ' + ${what});`
  appendFileSync(`${a}/opening-first.ts`, `let last = performance.now()\nsetInterval(() => { const n = performance.now(); if (n - last > 40) console.info('[step]        busy for ' + Math.round(n - last)); last = n }, 5)\n`)
  edit('src/lib/supabase.ts', 'connection.watched((input, init) => fetch(input, init))', `connection.watched(async (input, init) => { const w = String(input).split('?')[0]!.slice(-28); ${log("'ask ' + w")} const r = await fetch(input, init); ${log("'answer ' + w")} return r })`)
  edit('src/providers/AuthProvider.tsx', '      setUserId(id)', `      ${log("'told who is signed in'")}\n      setUserId(id)`)
  edit('src/data/savedCopy.ts', "    const c = await key()\n    if (!c || mine !== epoch) return waiting", `    ${log("'copy: wanted ' + tables.length")}\n    const c = await key()\n    ${log("'copy: key ' + !!c")}\n    if (!c || mine !== epoch) return waiting`)
  edit('src/data/savedCopy.ts', '    if (!found || mine !== epoch) return waiting', `    ${log("'copy: files read'")}\n    if (!found || mine !== epoch) return waiting`)
  edit('src/data/savedCopy.ts', '        const saved = JSON.parse(await c.open(bytes, boundTo(uid, table)))', `        const text = await c.open(bytes, boundTo(uid, table)); ${log("'copy: opened ' + table + ' ' + text.length")}\n        const saved = JSON.parse(text)`)
  edit('src/data/savedCopy.ts', '      let any = false\n', `      ${log("'copy: all opened'")}\n      let any = false\n`)
  edit('app/(app)/(tabs)/index.tsx', '  const d = useMemo(() => dashboardData(', `  ${log("'Home renders, loading ' + loading")}\n  const d = useMemo(() => dashboardData(`)
  edit('app/(app)/(tabs)/index.tsx', '  const cur = settings.currency', `  useEffect(() => { ${log("'Home committed'")} })\n  const cur = settings.currency`)
  edit('app/(app)/_layout.tsx', '  const segments = useSegments() as string[]', `  ${log("'app layout renders'")}\n  const segments = useSegments() as string[]`)
} else if (mode === 'steps') {
  const lines = readFileSync(a, 'utf8').split('\n').filter((l) => /\[(step|opening)\]|START u0|Displayed/.test(l)).map((l) => [Number(/^\s*(\d+\.\d+)/.exec(l)?.[1]) * 1000, l.replace(/^.*?ReactNativeJS\s*: /, '').slice(0, 150)])
  for (const [t, l] of lines) console.log(String(Math.round(t - lines[0][0])).padStart(6), l)
} else {
  const names = Object.fromEntries(readFileSync(a, 'utf8').trim().split('\n').map((l) => [l.slice(0, l.indexOf(' ')), l.slice(l.indexOf(' ') + 1).replace(/.*node_modules\//, '').replace(/.*\/LifeTrack\/LifeTrack\//, '')]))
  const log = readFileSync(b, 'utf8')
  const mods = [...log.matchAll(/\[mods\] (.*)/g)].flatMap(([, l]) => l.trim().split(' ').map((x) => x.split(':'))).map(([id, self, total, at]) => ({ name: names[id] ?? id, self: +self, total: +total, at: +at }))
  console.log(`${mods.length} of ${Object.keys(names).length} modules ran, ${Math.round(mods.reduce((s, m) => s + m.self, 0))} ms in all`)
  const by = {}
  for (const m of mods) { const p = m.name.startsWith('@') ? m.name.split('/').slice(0, 2).join('/') : /^(apps|packages)/.test(m.name) ? m.name.split('/').slice(0, 4).join('/') : m.name.split('/')[0]; (by[p] ??= { n: 0, self: 0 }).n++; by[p].self += m.self }
  console.log('BY PACKAGE\n' + Object.entries(by).sort((x, y) => y[1].self - x[1].self).slice(0, 45).map(([p, v]) => `${v.self.toFixed(1).padStart(8)} ms ${String(v.n).padStart(4)}  ${p}`).join('\n'))
  console.log('BY SELF\n' + [...mods].sort((x, y) => y.self - x.self).slice(0, 60).map((m) => `${m.self.toFixed(1).padStart(8)}  at ${m.at.toFixed(0).padStart(5)}  ${m.name}`).join('\n'))
  console.log('BY TOTAL\n' + [...mods].sort((x, y) => y.total - x.total).slice(0, 110).map((m) => `${m.total.toFixed(1).padStart(8)}  at ${m.at.toFixed(0).padStart(5)}  ${m.name}`).join('\n'))
}
