import { Gherkin, Given, it, layer, makeFeature, Then, When } from '@systemfsoftware/effect-gherkin-spec'
import { Effect } from 'effect'
import { expect } from 'vitest'
import { type FakeHistory, manifestPath, syncReport, type Tree, withFiles } from './__fixtures__/FakeHistory.js'

const Feature = makeFeature({ it, layer })

const LEDGER = '.changeset/ledger.yaml'

const manifest = (version: string, extra: Readonly<Record<string, string>> = {}): string =>
  JSON.stringify({ name: 'a', version, ...extra })

const forked: Tree = {
  [manifestPath('a')]: manifest('1.0.0'),
  'packages/a/CHANGELOG.md': '## 1.0.0\n',
  'packages/a/src/base.ts': 'base',
  'packages/a/src/beta.ts': 'beta',
  [LEDGER]: 'a@1.0.0:\n  - first\n',
}

const beta = withFiles({
  [manifestPath('a')]: manifest('1.1.0-beta.0'),
  'packages/a/CHANGELOG.md': '## 1.1.0-beta.0\n## 1.0.0\n',
  'packages/a/src/beta.ts': 'beta feature',
  [LEDGER]: 'a@1.0.0:\n  - first\na@1.1.0-beta.0:\n  - feature\n',
})(forked)

const base = withFiles({
  [manifestPath('a')]: manifest('1.0.1', { license: 'MIT' }),
  'packages/a/CHANGELOG.md': '## 1.0.1\n## 1.0.0\n',
  'packages/a/src/base.ts': 'base fix',
  [LEDGER]: 'a@1.0.0:\n  - first\na@1.0.1:\n  - fix\n',
})(forked)

const synced = withFiles({
  [manifestPath('a')]: manifest('1.1.0-beta.0', { license: 'MIT' }),
  'packages/a/CHANGELOG.md': '## 1.1.0-beta.0\n## 1.0.0\n',
  'packages/a/src/base.ts': 'base fix',
  'packages/a/src/beta.ts': 'beta feature',
  [LEDGER]: 'a@1.0.0:\n  - first\na@1.0.1:\n  - fix\na@1.1.0-beta.0:\n  - feature\n',
})(forked)

const syncOf = (head: Tree): FakeHistory => ({
  mergeBase: 'b1',
  commits: [
    { sha: 'a0', parents: [], tree: forked },
    { sha: 'm1', parents: ['a0'], tree: base },
    { sha: 'b1', parents: ['a0'], tree: beta },
    { sha: 'r1', parents: ['b1'], tree: forked },
    { sha: 'x1', parents: ['r1', 'm1'], tree: base },
    { sha: 's1', parents: ['x1'], tree: head },
  ],
  range: ['r1', 'x1', 's1'],
  refs: { 'origin/main': 'm1' },
})

Feature('The changeset gate accepts a beta sync only as the merge of the base branch').body(({ scenario }) => {
  scenario(
    'A sync holding both sides and the higher versions passes without an intent',
    Gherkin.Do.pipe(
      Given('a sync pull request')('history', () => Effect.succeed(syncOf(synced))),
      When('the gate runs')('report', (s) => syncReport(s.history)),
      Then('it passes')((s) => Effect.sync(() => expect(s.report?.ok).toBe(true))),
    ),
  )

  const tampered = [
    ['an edit neither side made', 'packages/a/src/new.ts', { 'packages/a/src/new.ts': 'smuggled' }],
    ['a lower version', manifestPath('a'), { [manifestPath('a')]: manifest('1.0.1', { license: 'MIT' }) }],
    ['a dropped base manifest field', manifestPath('a'), { [manifestPath('a')]: manifest('1.1.0-beta.0') }],
    ['a reverted base change', 'packages/a/src/base.ts', { 'packages/a/src/base.ts': 'base' }],
    ['a dropped ledger entry', LEDGER, { [LEDGER]: 'a@1.0.0:\n  - first\na@1.1.0-beta.0:\n  - feature\n' }],
  ] as const

  for (const [what, path, files] of tampered) {
    scenario(
      `A sync carrying ${what} is refused`,
      Gherkin.Do.pipe(
        Given('a sync pull request altered after the merge')(
          'history',
          () => Effect.succeed(syncOf(withFiles(files)(synced))),
        ),
        When('the gate runs')('report', (s) => syncReport(s.history)),
        Then('it refuses, naming the path')((s) =>
          Effect.sync(() => {
            expect(s.report?.ok).toBe(false)
            expect(s.report?.text).toContain(`  ${path}`)
          })
        ),
      ),
    )
  }

  scenario(
    'A branch that merges nothing from the base branch is left to the ordinary gate',
    Gherkin.Do.pipe(
      Given('a sync branch holding only its own commit')(
        'history',
        () => Effect.succeed({ ...syncOf(synced), range: ['r1'] }),
      ),
      When('the gate runs')('report', (s) => syncReport(s.history)),
      Then('it gives no verdict')((s) => Effect.sync(() => expect(s.report).toBeUndefined())),
    ),
  )
})
