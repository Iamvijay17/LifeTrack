// TEMPORARY: which modules cost time while the app opens.  patch <app> <ids file> | read <ids file>
import { appendFileSync, globSync, readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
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
} else {
  const names = Object.fromEntries(readFileSync(a, 'utf8').trim().split('\n').map((l) => [l.slice(0, l.indexOf(' ')), l.slice(l.indexOf(' ') + 1).replace(/.*node_modules\//, '').replace(/.*\/LifeTrack\/LifeTrack\//, '')]))
  const log = execFileSync('adb', ['logcat', '-d', '-s', 'ReactNativeJS'], { encoding: 'utf8', maxBuffer: 1e8 })
  const mods = [...log.matchAll(/\[mods\] (.*)/g)].flatMap(([, l]) => l.trim().split(' ').map((x) => x.split(':'))).map(([id, self, total, at]) => ({ name: names[id] ?? id, self: +self, total: +total, at: +at }))
  console.log(`${mods.length} of ${Object.keys(names).length} modules ran, ${Math.round(mods.reduce((s, m) => s + m.self, 0))} ms in all`)
  const by = {}
  for (const m of mods) { const p = m.name.startsWith('@') ? m.name.split('/').slice(0, 2).join('/') : /^(apps|packages)/.test(m.name) ? m.name.split('/').slice(0, 4).join('/') : m.name.split('/')[0]; (by[p] ??= { n: 0, self: 0 }).n++; by[p].self += m.self }
  console.log('BY PACKAGE\n' + Object.entries(by).sort((x, y) => y[1].self - x[1].self).slice(0, 45).map(([p, v]) => `${v.self.toFixed(1).padStart(8)} ms ${String(v.n).padStart(4)}  ${p}`).join('\n'))
  console.log('BY SELF\n' + [...mods].sort((x, y) => y.self - x.self).slice(0, 60).map((m) => `${m.self.toFixed(1).padStart(8)}  at ${m.at.toFixed(0).padStart(5)}  ${m.name}`).join('\n'))
  console.log('BY TOTAL\n' + [...mods].sort((x, y) => y.total - x.total).slice(0, 110).map((m) => `${m.total.toFixed(1).padStart(8)}  at ${m.at.toFixed(0).padStart(5)}  ${m.name}`).join('\n'))
}
