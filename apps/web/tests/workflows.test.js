// What GitHub runs for this public repository, and with which rights. A tag like `v7` can be moved to other code by whoever owns it, a commit cannot.
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'

const folder = resolve(__dirname, '../../../.github/workflows')
const workflows = readdirSync(folder)
  .filter((name) => /\.ya?ml$/.test(name))
  .map((name) => ({ name, text: readFileSync(join(folder, name), 'utf8').replace(/^\s*#.*$/gm, '') }))
const trusted = workflows.filter(({ text }) => /\$\{\{\s*secrets\.|^\s*[\w-]+: write\b|write-all/m.test(text))

it('every workflow runs only actions that are pinned to a commit', () => {
  const loose = workflows.flatMap(({ name, text }) =>
    [...text.matchAll(/uses:\s*(\S+)(.*)/g)]
      .filter(([, action, note]) => !/@[0-9a-f]{40}$/.test(action) || !/^ # v[\d.]+$/.test(note))
      .map(([, action]) => `${name}: ${action}`),
  )
  expect(loose).toEqual([])
})
it('one that gets a secret or may write is not started by a pull request, which anybody can open', () => {
  expect(trusted.map((w) => w.name)).toEqual(
    expect.arrayContaining(['android-release.yml', 'db-migrate.yml', 'deploy-functions.yml', 'version-bump.yml']),
  )
  expect(trusted.filter(({ text }) => /^\s*pull_request/m.test(text)).map((w) => w.name)).toEqual([])
  expect(workflows.filter(({ text }) => text.includes('pull_request_target')).map((w) => w.name)).toEqual([])
})
