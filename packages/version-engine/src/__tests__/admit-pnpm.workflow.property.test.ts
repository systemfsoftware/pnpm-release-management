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
import * as fc from 'effect/testing/FastCheck'
import { admitPnpm } from '../admit-pnpm.workflow.js'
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

const commandOf = (input: {
  readonly pnpm: string
  readonly storage: 'registry' | 'repository'
  readonly member: Member
  readonly bump: 'none' | 'patch' | 'minor' | 'major' | undefined
}): PnpmAdmitCommand =>
  PnpmAdmitCommand.make({
    pnpmVersion: PackageVersion.make(input.pnpm),
    changelogStorage: input.storage,
    changelogDir: RelativePath.make('.changeset/changelogs'),
    surfaces: [],
    members: [input.member],
    intents: [input.bump].flatMap((bump) => {
      if (bump === undefined) return []
      return [{
        path: RelativePath.make('.changeset/one.md'),
        packages: [{ name: input.member.name, bump }],
        summary: IntentSummary.make('one'),
      }]
    }),
  })

const answerOf = (command: PnpmAdmitCommand): string =>
  Result.match(admitPnpm(command), {
    onFailure: (refusal) => refusal._tag,
    onSuccess: (admission) =>
      Match.value(admission).pipe(
        Match.tag('PnpmAdmitted', () => 'run'),
        Match.tag('PnpmNothingPending', () => 'idle'),
        Match.exhaustive,
      ),
  })

const bumpArb = fc.constantFrom('patch' as const, 'minor' as const, 'major' as const)

it.prop(
  '∀cmd_Admit_⊥PnpmBelow12.9Runs',
  [unsupportedArb, startedArb, bumpArb],
  ([pnpm, version, bump]) =>
    answerOf(commandOf({ pnpm, storage: 'repository', member: memberOf(version, true), bump })) ===
      'VersionPnpmTooOld',
)

it.prop(
  '∀cmd_Admit_≡SupportedPnpmRunsPendingChanges',
  [supportedArb, startedArb, bumpArb],
  ([pnpm, version, bump]) =>
    answerOf(commandOf({ pnpm, storage: 'repository', member: memberOf(version, true), bump })) === 'run',
)

it.prop(
  '∀cmd_Admit_⊥RegistryChangelogsRun',
  [supportedArb, startedArb, bumpArb],
  ([pnpm, version, bump]) =>
    answerOf(commandOf({ pnpm, storage: 'registry', member: memberOf(version, true), bump })) ===
      'VersionChangelogStorageRequired',
)

it.prop(
  '∀cmd_Admit_⊥UnstartedPublicPackageIsConsumed',
  [supportedArb, bumpArb],
  ([pnpm, bump]) =>
    answerOf(commandOf({ pnpm, storage: 'repository', member: memberOf('0.0.0', true), bump })) ===
      'VersionFirstVersionRequired',
)

it.prop(
  '∀cmd_Admit_≡UnreleasedUnstartedRuns',
  [
    supportedArb,
    fc.oneof(
      bumpArb.map((bump) => ({ publishable: false, bump })),
      fc.constant({ publishable: true, bump: 'none' as const }),
    ),
  ],
  ([pnpm, { publishable, bump }]) =>
    answerOf(commandOf({ pnpm, storage: 'repository', member: memberOf('0.0.0', publishable), bump })) === 'run',
)

it.prop(
  '∀cmd_Admit_≡NothingPendingSkipsPnpm',
  [supportedArb, versionArb],
  ([pnpm, version]) =>
    answerOf(commandOf({ pnpm, storage: 'repository', member: memberOf(version, true), bump: undefined })) === 'idle',
)
