// The build stamp that changes on every deploy without anyone editing a file: the UTC build time, plus the commit when known.
// Shared by vite.config.js and the unit tests.
import { execSync } from 'node:child_process'
import process from 'node:process'

export function buildStamp(now = new Date()) {
  const s = now.toISOString() // 2026-11-30T16:09:00.000Z -> 261130.1609
  return `${s.slice(2, 4)}${s.slice(5, 7)}${s.slice(8, 10)}.${s.slice(11, 13)}${s.slice(14, 16)}`
}

/** Short commit id: from the host (Vercel, GitHub Actions) or from local git; '' when neither is available. */
export function commitId(env = process.env, git = () => execSync('git rev-parse HEAD', { stdio: ['ignore', 'pipe', 'ignore'] })) {
  let sha = env.VERCEL_GIT_COMMIT_SHA || env.GITHUB_SHA
  if (!sha) {
    try {
      sha = String(git())
    } catch {
      return ''
    }
  }
  return sha.trim().slice(0, 7)
}
