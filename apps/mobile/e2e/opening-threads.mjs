// TEMPORARY: what every thread of the app does while it opens: all of them are asked again and again (SIGQUIT), and what is not waiting is told.
import { APP, ask, close, shell, sleep } from './device.mjs'
for (let round = 0; round < 2; round++) {
  await close(); await sleep(2000)
  ask('rm -f /data/anr/*'); ask('logcat -c')
  ask(`am start -n ${APP}/.MainActivity > /dev/null; for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24 25; do p=$(pidof ${APP}); [ -n "$p" ] && kill -3 $p; sleep 0.07; done`)
  await sleep(4000)
  console.log(`=== round ${round + 1}\n${ask("logcat -d -v epoch | grep -E 'START u0.*lifetrack|\\[opening\\]|Displayed com.iam'")}`)
  for (const file of ask('ls /data/anr').split(/\s+/).filter(Boolean).sort()) {
    const text = ask(`cat /data/anr/${file}`)
    console.log(`--- ${/Cmd line|----- pid .*/.exec(text)?.[0]}`)
    for (const t of text.split(/\n\n/)) {
      const name = /^"([^"]+)".* (\w+)$/m.exec(t)
      if (!name || !/main|expo|mqt|module|OkHttp|Default|pool|worker/i.test(name[1])) continue
      const frames = [...t.matchAll(/^\s+(?:at|native: #\d+ pc \w+)\s+(.*)$/gm)].map((m) => m[1])
      const idle = /MessageQueue.nativePollOnce|LockSupport.park|Object.wait|Unsafe.park|SignalCatcher|epoll_wait/
      if (!frames.length || (idle.test(frames.slice(0, 6).join()) && !/iamvijay|expo\.modules|facebook/.test(frames.slice(0, 14).join()))) continue
      console.log(`  [${name[1]}] ${name[2]}\n${frames.filter((f) => !/^java\.lang\.reflect|kotlinx\.coroutines|^\/apex.*libc/.test(f)).slice(0, 22).map((f) => `      ${f.slice(0, 150)}`).join('\n')}`)
    }
  }
}
