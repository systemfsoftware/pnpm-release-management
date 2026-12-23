import { it } from '@effect/vitest'
import {
  IntentSummary,
  type Member,
  PackageName,
  PackageVersion,
  RelativePath,
} from '@systemfsoftware/release-language'
import * as Match from 'effect/Match'
import * as Result from 'effect/Result'
import * as S from 'effect/Schema'
import * as fc from 'effect/testing/FastCheck'
import { admitPnpm, PnpmAdmitted, PnpmNothingPending } from '../admit-pnpm.workflow.js'
import { PnpmAdmitCommand } from '../pnpm.schema.js'

const part = fc.integer({ min: 0, max: 40 })

const versionArb = fc.tuple(part, part, part).map((parts) => parts.join('.'))

const supportedArb = fc.oneof(
  fc.tuple(fc.integer({ min: 9, max: 40 }), part).map(([minor, patch]) => `12.${minor}.${patch}`),
  fc.tuple(fc.integer({ min: 13, max: 40 }), part, part).map((parts) => parts.join('.')),
)

const unsupportedArb = fc.oneof(
  fc.tuple(fc.integer({ min: 0, max: 8 }), part).map(([minor, patch]) => `12.${minor}.${patch}`),
  fc.tuple(fc.integer({ min: 0, max: 11 }), part, part).map((parts) => parts.join('.')),
)

const startedArb = versionArb.filter((version) => version !== '0.0.0')

const memberOf = (version: string, publishable: boolean): Member => {
  const name = PackageName.make('@x/a')
  return {
    name,
    dir: RelativePath.make('packages/a'),
    manifest: { name, version: PackageVersion.make(version), private: !publishable },
    publishable,
  }
}

const bumpArb = fc.constantFrom('patch' as const, 'minor' as const, 'major' as const)

const commandArb = (drawn: {
  readonly pnpm: fc.Arbitrary<string>
  readonly storage: 'registry' | 'repository'
  readonly version: fc.Arbitrary<string>
  readonly publishable: boolean
  readonly bumps: fc.Arbitrary<ReadonlyArray<'none' | 'patch' | 'minor' | 'major'>>
}): fc.Arbitrary<PnpmAdmitCommand> =>
  fc.tuple(drawn.pnpm, drawn.version, drawn.bumps).map(([pnpm, version, bumps]) => {
    const member = memberOf(version, drawn.publishable)
    return PnpmAdmitCommand.make({
      pnpmVersion: PackageVersion.make(pnpm),
      channel: 'stable',
      changelogStorage: drawn.storage,
      changelogDir: RelativePath.make('.changeset/changelogs'),
      surfaces: [],
      members: [member],
      intents: bumps.map((bump) => ({
        path: RelativePath.make('.changeset/one.md'),
        packages: [{ name: member.name, bump }],
        summary: IntentSummary.make('one'),
      })),
    })
  })

const PUBLIC_WITH_A_CHANGE = {
  pnpm: supportedArb,
  storage: 'repository',
  version: startedArb,
  publishable: true,
  bumps: fc.tuple(bumpArb),
} as const

it.prop(
  '∀cmd_Admit_⊥PnpmBelow12.9Runs',
  [commandArb({ ...PUBLIC_WITH_A_CHANGE, pnpm: unsupportedArb })],
  ([command]) =>
    Result.match(admitPnpm(command), {
      onFailure: (refusal) =>
        Match.value(refusal).pipe(
          Match.tag('VersionPnpmTooOld', (old) => old.found === command.pnpmVersion),
          Match.orElse(() => false),
        ),
      onSuccess: () => false,
    }),
)

it.prop(
  '∀cmd_Admit_≡SupportedPnpmRunsPendingChanges',
  [commandArb(PUBLIC_WITH_A_CHANGE)],
  ([command]) =>
    Result.match(admitPnpm(command), {
      onFailure: () => false,
      onSuccess: (admission) => S.is(PnpmAdmitted)(admission),
    }),
)

it.prop(
  '∀cmd_Admit_⊥RegistryChangelogsRun',
  [commandArb({ ...PUBLIC_WITH_A_CHANGE, storage: 'registry' })],
  ([command]) =>
    Result.match(admitPnpm(command), {
      onFailure: (refusal) =>
        Match.value(refusal).pipe(
          Match.tag('VersionChangelogStorageRequired', () => true),
          Match.orElse(() => false),
        ),
      onSuccess: () => false,
    }),
)

it.prop(
  '∀cmd_Admit_⊥UnstartedPublicPackageIsConsumed',
  [commandArb({ ...PUBLIC_WITH_A_CHANGE, version: fc.constant('0.0.0') })],
  ([command]) =>
    Result.match(admitPnpm(command), {
      onFailure: (refusal) =>
        Match.value(refusal).pipe(
          Match.tag('VersionFirstVersionRequired', () => true),
          Match.orElse(() => false),
        ),
      onSuccess: () => false,
    }),
)

it.prop(
  '∀cmd_Admit_≡UnreleasedUnstartedRuns',
  [
    fc.oneof(
      commandArb({ ...PUBLIC_WITH_A_CHANGE, version: fc.constant('0.0.0'), publishable: false }),
      commandArb({ ...PUBLIC_WITH_A_CHANGE, version: fc.constant('0.0.0'), bumps: fc.constant(['none']) }),
    ),
  ],
  ([command]) =>
    Result.match(admitPnpm(command), {
      onFailure: () => false,
      onSuccess: (admission) => S.is(PnpmAdmitted)(admission),
    }),
)

it.prop(
  '∀cmd_Admit_≡NothingPendingSkipsPnpm',
  [commandArb({ ...PUBLIC_WITH_A_CHANGE, version: versionArb, bumps: fc.constant([]) })],
  ([command]) =>
    Result.match(admitPnpm(command), {
      onFailure: () => false,
      onSuccess: (admission) => S.is(PnpmNothingPending)(admission),
    }),
)
