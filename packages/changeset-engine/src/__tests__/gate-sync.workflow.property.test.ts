import { it } from '@effect/vitest'
import { RelativePath } from '@systemfsoftware/release-language'
import * as Match from 'effect/Match'
import * as Result from 'effect/Result'
import * as fc from 'effect/testing/FastCheck'
import { gateSync, SyncCommand, type SyncedFile } from '../gate-sync.workflow.js'

type Side = 'neither' | 'beta' | 'base'

interface Drawn {
  readonly sources: ReadonlyArray<Side>
  readonly betaHigher: boolean
  readonly altered: number
}

const FILES = 6

const drawnArb: fc.Arbitrary<Drawn> = fc.record({
  sources: fc.array(fc.constantFrom<Side>('neither', 'beta', 'base'), { minLength: 3, maxLength: 3 }),
  betaHigher: fc.boolean(),
  altered: fc.nat({ max: FILES - 1 }),
})

const manifest = (version: string, extra: Readonly<Record<string, string>>): string =>
  JSON.stringify({ name: 'a', version, ...extra })

const changedOn = (side: Side, on: Side): string => {
  if (side === on) return `${on} edit`
  return 'forked'
}

const mergedOf = (side: Side): string => {
  if (side === 'neither') return 'forked'
  return `${side} edit`
}

const sourceFile = (side: Side, index: number): SyncedFile => ({
  path: RelativePath.make(`packages/a/src/${index}.ts`),
  role: 'file',
  ancestor: 'forked',
  beta: changedOn(side, 'beta'),
  base: changedOn(side, 'base'),
  head: mergedOf(side),
  betaHigher: false,
})

const higherOf = (betaHigher: boolean, beta: string, base: string): string => {
  if (betaHigher) return beta
  return base
}

const UNION = 'a@forked:\n  - a\na@base:\n  - b\na@beta:\n  - c\n'

const faithfulFiles = (drawn: Drawn): ReadonlyArray<SyncedFile> => [
  ...drawn.sources.map(sourceFile),
  {
    path: RelativePath.make('packages/a/package.json'),
    role: 'manifest',
    ancestor: manifest('1.0.0', {}),
    beta: manifest('2.0.0-beta.0', {}),
    base: manifest('1.0.1', { license: 'MIT' }),
    head: manifest(higherOf(drawn.betaHigher, '2.0.0-beta.0', '1.0.1'), { license: 'MIT' }),
    betaHigher: drawn.betaHigher,
  },
  {
    path: RelativePath.make('packages/a/CHANGELOG.md'),
    role: 'changelog',
    ancestor: 'forked notes',
    beta: 'beta notes',
    base: 'base notes',
    head: higherOf(drawn.betaHigher, 'beta notes', 'base notes'),
    betaHigher: drawn.betaHigher,
  },
  {
    path: RelativePath.make('.changeset/ledger.yaml'),
    role: 'ledger',
    ancestor: 'a@forked:\n  - a\n',
    beta: 'a@forked:\n  - a\na@beta:\n  - c\n',
    base: 'a@forked:\n  - a\na@base:\n  - b\n',
    head: UNION,
    betaHigher: false,
    ledgerUnion: UNION,
  },
]

const otherSide = (file: SyncedFile | undefined): string | undefined => {
  if (file === undefined) return undefined
  return otherSideOf(file)
}

const otherSideOf = (file: SyncedFile): string | undefined =>
  Match.value(file.role).pipe(
    Match.when('manifest', () => manifest(higherOf(file.betaHigher, '1.0.1', '2.0.0-beta.0'), { license: 'MIT' })),
    Match.when('changelog', () => higherOf(file.betaHigher, 'base notes', 'beta notes')),
    Match.when('ledger', () => file.beta),
    Match.when('file', () => 'smuggled'),
    Match.exhaustive,
  )

const faithfulArb = fc
  .tuple(drawnArb, fc.stringMatching(/^[0-9a-f]{40}$/), fc.nat({ max: FILES }))
  .map(([drawn, merged, count]) => SyncCommand.make({ merged, files: faithfulFiles(drawn).slice(0, count) }))

const alteredArb = drawnArb.map((drawn) => {
  const faithful = faithfulFiles(drawn)
  const target = faithful[drawn.altered]
  const files = faithful.map((file, index) => {
    if (index !== drawn.altered) return file
    return { ...file, head: otherSide(target) }
  })
  return { command: SyncCommand.make({ merged: 'main-tip', files }), path: `${target?.path}` }
})

const unmergedArb = drawnArb.map((drawn) => SyncCommand.make({ files: faithfulFiles(drawn) }))

it.prop(
  '∀sync_HoldingTheMergeAndTheHigherVersion_=HeldAtThatCommitAndPathCount',
  [faithfulArb],
  ([command]) =>
    Result.match(gateSync(command), {
      onFailure: () => false,
      onSuccess: (decision) =>
        Match.value(decision).pipe(
          Match.tag('NotSync', () => false),
          Match.tag('SyncHeld', (held) => held.merged === command.merged && held.paths === command.files.length),
          Match.exhaustive,
        ),
    }),
)

it.prop(
  '∀sync_AlteredInOnePath_=RefusedNamingExactlyIt',
  [alteredArb],
  ([altered]) =>
    Result.match(gateSync(altered.command), {
      onSuccess: () => false,
      onFailure: (diverged) => diverged.paths.join(',') === altered.path,
    }),
)

it.prop(
  '∀branch_MergingNothingFromTheBase_=NotSync',
  [unmergedArb],
  ([command]) =>
    Result.match(gateSync(command), {
      onFailure: () => false,
      onSuccess: (decision) =>
        Match.value(decision).pipe(
          Match.tag('NotSync', () => true),
          Match.tag('SyncHeld', () => false),
          Match.exhaustive,
        ),
    }),
)
