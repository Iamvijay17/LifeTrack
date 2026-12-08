import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildStamp, commitId } from '../scripts/build-info.js'
import { bumpVersion } from '../../../scripts/bump-version.mjs'

describe('build stamp', () => {
  it('is the UTC build time', () => {
    expect(buildStamp(new Date('2026-11-30T16:09:59Z'))).toBe('261130.1609')
  })
  it('takes the commit from the host, then git, else nothing', () => {
    expect(commitId({ VERCEL_GIT_COMMIT_SHA: 'abcdef1234567' })).toBe('abcdef1')
    expect(commitId({}, () => '1234567890\n')).toBe('1234567')
    expect(
      commitId({}, () => {
        throw new Error('no git')
      }),
    ).toBe('')
  })
})

describe('bumpVersion', () => {
  it('raises the patch number in the app config and both package files', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'lt-version-'))
    const put = (f, text) => {
      mkdirSync(path.dirname(path.join(root, f)), { recursive: true })
      writeFileSync(path.join(root, f), text)
    }
    put('apps/mobile/app.config.ts', "const config = {\n  version: '2.9.9',\n}\n")
    put('apps/mobile/package.json', '{\n  "name": "m",\n  "version": "1.1.0"\n}\n')
    put('apps/web/package.json', '{\n  "name": "w",\n  "version": "1.0.0"\n}\n')
    try {
      expect(bumpVersion(root)).toBe('2.9.10')
      for (const f of ['apps/mobile/app.config.ts', 'apps/mobile/package.json', 'apps/web/package.json'])
        expect(readFileSync(path.join(root, f), 'utf8')).toContain('2.9.10')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
