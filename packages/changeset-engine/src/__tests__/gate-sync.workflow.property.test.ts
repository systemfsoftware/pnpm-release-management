import { it } from '@effect/vitest'
import { Effect } from 'effect'
import * as fc from 'effect/testing/FastCheck'
import { type FakeHistory, manifestPath, syncReport, type Tree } from '../../tests/__fixtures__/FakeHistory.js'

const SOURCES = ['packages/a/src/x.ts', 'packages/a/src/y.ts', 'packages/a/src/z.ts'] as const
const MANIFEST = manifestPath('a')
const CHANGELOG = 'packages/a/CHANGELOG.md'
const LEDGER = '.changeset/ledger.yaml'

type Side = 'neither' | 'beta' | 'base'

const BY_PRECEDENCE = [
  '1.0.1-alpha',
  '1.0.1-alpha.1',
  '1.0.1-alpha.beta',
  '1.0.1-beta',
  '1.0.1-beta.2',
  '1.0.1-beta.11',
  '1.0.1-rc.1',
  '1.0.1',
  '1.9.0',
  '1.10.0-0',
  '1.10.0',
  '10.0.0',
] as const

interface Change {
  readonly sources: ReadonlyArray<Side>
  readonly ranks: ReadonlyArray<number>
  readonly betaBuild: '' | '+build.7'
}

const changeArb: fc.Arbitrary<Change> = fc.record({
  sources: fc.tuple(...SOURCES.map(() => fc.constantFrom<Side>('neither', 'beta', 'base'))),
  ranks: fc.uniqueArray(fc.nat({ max: BY_PRECEDENCE.length - 1 }), { minLength: 2, maxLength: 2 }),
  betaBuild: fc.constantFrom<Change['betaBuild']>('', '+build.7'),
})

const manifest = (version: string, extra: Readonly<Record<string, string>>): string =>
  JSON.stringify({ name: 'a', version, ...extra })

const sourcesAt = (change: Change, side: Side): Tree =>
  Object.fromEntries(SOURCES.map((path, index) => {
    if (change.sources[index] === side) return [path, `${side} edit`]
    return [path, 'forked']
  }))

const mergedSources = (change: Change): Tree =>
  Object.fromEntries(SOURCES.map((path, index) => {
    const side = change.sources[index]
    if (side === 'neither') return [path, 'forked']
    return [path, `${side} edit`]
  }))

const LEDGER_FORKED = 'a@1.0.0:\n  - first\n'
const LEDGER_BASE_ENTRY = 'a@base:\n  - base\n'
const LEDGER_BETA_ENTRY = 'a@beta:\n  - beta\n'

const versionsOf = (change: Change) => {
  const [betaRank = 0, baseRank = 0] = change.ranks
  const beta = { version: `${BY_PRECEDENCE[betaRank]}${change.betaBuild}`, changelog: 'beta notes' }
  const base = { version: `${BY_PRECEDENCE[baseRank]}`, changelog: 'base notes' }
  if (betaRank > baseRank) return { beta, base, higher: beta, lower: base }
  return { beta, base, higher: base, lower: beta }
}

const forkedTree = (change: Change): Tree => ({
  ...sourcesAt(change, 'neither'),
  [MANIFEST]: manifest('1.0.0', {}),
  [CHANGELOG]: 'forked notes',
  [LEDGER]: LEDGER_FORKED,
})

const betaTree = (change: Change): Tree => ({
  ...sourcesAt(change, 'beta'),
  [MANIFEST]: manifest(versionsOf(change).beta.version, {}),
  [CHANGELOG]: versionsOf(change).beta.changelog,
  [LEDGER]: `${LEDGER_FORKED}${LEDGER_BETA_ENTRY}`,
})

const baseTree = (change: Change): Tree => ({
  ...sourcesAt(change, 'base'),
  [MANIFEST]: manifest(versionsOf(change).base.version, { license: 'MIT' }),
  [CHANGELOG]: versionsOf(change).base.changelog,
  [LEDGER]: `${LEDGER_FORKED}${LEDGER_BASE_ENTRY}`,
})

const faithfulTree = (change: Change): Tree => ({
  ...mergedSources(change),
  [MANIFEST]: manifest(versionsOf(change).higher.version, { license: 'MIT' }),
  [CHANGELOG]: versionsOf(change).higher.changelog,
  [LEDGER]: `${LEDGER_FORKED}${LEDGER_BASE_ENTRY}${LEDGER_BETA_ENTRY}`,
})

const syncOf = (change: Change, head: Tree): FakeHistory => ({
  mergeBase: 'b1',
  commits: [
    { sha: 'a0', parents: [], tree: forkedTree(change) },
    { sha: 'm1', parents: ['a0'], tree: baseTree(change) },
    { sha: 'b1', parents: ['a0'], tree: betaTree(change) },
    { sha: 'r1', parents: ['b1'], tree: forkedTree(change) },
    { sha: 'x1', parents: ['r1', 'm1'], tree: baseTree(change) },
    { sha: 's1', parents: ['x1'], tree: head },
  ],
  range: ['r1', 'x1', 's1'],
  refs: { 'origin/main': 'm1' },
})

interface Tamper {
  readonly path: string
  readonly content: (change: Change) => string
}

const TAMPERS: ReadonlyArray<Tamper> = [
  ...SOURCES.map((path): Tamper => ({ path, content: () => 'smuggled' })),
  { path: 'packages/a/src/added.ts', content: () => 'smuggled' },
  { path: MANIFEST, content: (change) => manifest(versionsOf(change).lower.version, { license: 'MIT' }) },
  { path: MANIFEST, content: (change) => manifest(versionsOf(change).higher.version, {}) },
  { path: CHANGELOG, content: (change) => versionsOf(change).lower.changelog },
  { path: LEDGER, content: () => `${LEDGER_FORKED}${LEDGER_BETA_ENTRY}` },
]

it.effect.prop(
  '∀sync_HoldingTheMergeAndTheHigherVersion_=Passes',
  [changeArb],
  ([change]) =>
    Effect.map(syncReport(syncOf(change, faithfulTree(change))), (report) => report !== undefined && report.ok),
)

it.effect.prop(
  '∀sync_AlteredInOnePath_=RefusedNamingIt',
  [changeArb, fc.constantFrom(...TAMPERS)],
  ([change, tamper]) =>
    Effect.map(
      syncReport(syncOf(change, { ...faithfulTree(change), [tamper.path]: tamper.content(change) })),
      (report) => report !== undefined && !report.ok && report.text.includes(`  ${tamper.path}`),
    ),
)

it.effect.prop(
  '∀branch_MergingNothingFromTheBase_=NoVerdict',
  [changeArb],
  ([change]) =>
    Effect.map(
      syncReport({ ...syncOf(change, faithfulTree(change)), range: ['r1'] }),
      (report) => report === undefined,
    ),
)
