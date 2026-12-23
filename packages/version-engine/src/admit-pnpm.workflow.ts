import { Workflow } from '@systemfsoftware/effect-cell-types'
import {
  DecisionTypeId,
  PackageName,
  PackageVersion,
  RelativePath,
  type VersionChangelogStorageRequired,
  type VersionFirstVersionRequired,
  type VersionPnpmTooOld,
  type VersionSurfacePackageMissing,
  type VersionUnknownPackage,
} from '@systemfsoftware/release-language'
import * as Match from 'effect/Match'
import * as Result from 'effect/Result'
import * as S from 'effect/Schema'
import { PnpmAdmitCommand } from './pnpm.schema.js'

const PNPM_FLOOR = PackageVersion.make('12.9.0')
const WORKSPACE_FILE = RelativePath.make('pnpm-workspace.yaml')
const UNSTARTED = PackageVersion.make('0.0.0')

export class PnpmAdmitted extends S.TaggedClass<PnpmAdmitted>()(
  'PnpmAdmitted',
  {},
) {
  readonly [DecisionTypeId] = DecisionTypeId
}

export class PnpmNothingPending extends S.TaggedClass<PnpmNothingPending>()(
  'PnpmNothingPending',
  {},
) {
  readonly [DecisionTypeId] = DecisionTypeId
}

export type PnpmAdmission = PnpmAdmitted | PnpmNothingPending

export type PnpmRefused =
  | VersionPnpmTooOld
  | VersionChangelogStorageRequired
  | VersionSurfacePackageMissing
  | VersionUnknownPackage
  | VersionFirstVersionRequired

const TooOldCase = S.TaggedStruct('TooOld', { found: PackageVersion })
const StorageUnsetCase = S.TaggedStruct('StorageUnset', {})
const SurfaceUnnamedCase = S.TaggedStruct('SurfaceUnnamed', { path: RelativePath })
const SurfaceUnknownCase = S.TaggedStruct('SurfaceUnknown', { package: PackageName })
const UnstartedCase = S.TaggedStruct('Unstarted', { package: PackageName, path: RelativePath })
const PendingCase = S.TaggedStruct('Pending', {})
const IdleCase = S.TaggedStruct('Idle', {})

type AdmitCase =
  | S.Schema.Type<typeof TooOldCase>
  | S.Schema.Type<typeof StorageUnsetCase>
  | S.Schema.Type<typeof SurfaceUnnamedCase>
  | S.Schema.Type<typeof SurfaceUnknownCase>
  | S.Schema.Type<typeof UnstartedCase>
  | S.Schema.Type<typeof PendingCase>
  | S.Schema.Type<typeof IdleCase>

const coreKeyOf = (version: string): string =>
  version.split(/[-+]/, 1).join('').split('.').map((part) => part.padStart(12, '0')).join('')

const surfaceCaseOf = (command: PnpmAdmitCommand): AdmitCase | undefined => {
  for (const target of command.surfaces) {
    const named = target.surface.package
    if (named === undefined) return SurfaceUnnamedCase.make({ path: target.file })
    if (!command.members.some((member) => member.name === named)) return SurfaceUnknownCase.make({ package: named })
  }
  return undefined
}

// pnpm consumes a changeset for a public package at 0.0.0 and leaves the version at 0.0.0, losing the change.
const unstartedCaseOf = (command: PnpmAdmitCommand): AdmitCase | undefined => {
  const released = command.intents.flatMap((intent) =>
    intent.packages.filter((entry) => entry.bump !== 'none').map((entry) => entry.name)
  )
  const unstarted = command.members.find((member) =>
    member.publishable && member.manifest.version === UNSTARTED && released.includes(member.name)
  )
  if (unstarted === undefined) return undefined
  return UnstartedCase.make({ package: unstarted.name, path: unstarted.dir })
}

const admitCaseOf = (command: PnpmAdmitCommand): AdmitCase => {
  if (coreKeyOf(command.pnpmVersion) < coreKeyOf(PNPM_FLOOR)) return TooOldCase.make({ found: command.pnpmVersion })
  if (command.changelogStorage !== 'repository') return StorageUnsetCase.make({})
  const refused = surfaceCaseOf(command) ?? unstartedCaseOf(command)
  if (refused !== undefined) return refused
  if (command.intents.length === 0) return IdleCase.make({})
  return PendingCase.make({})
}

export const admitPnpm: Workflow.Workflow<PnpmAdmitCommand, PnpmAdmission, PnpmRefused> = Workflow.make(
  PnpmAdmitCommand,
  (command): Result.Result<PnpmAdmission, PnpmRefused> =>
    Match.value(admitCaseOf(command)).pipe(
      Match.tag(
        'TooOld',
        (old): Result.Result<never, VersionPnpmTooOld> =>
          Result.fail({ _tag: 'VersionPnpmTooOld', found: old.found, required: PNPM_FLOOR }),
      ),
      Match.tag(
        'StorageUnset',
        (): Result.Result<never, VersionChangelogStorageRequired> =>
          Result.fail({ _tag: 'VersionChangelogStorageRequired', path: WORKSPACE_FILE }),
      ),
      Match.tag(
        'SurfaceUnnamed',
        (unnamed): Result.Result<never, VersionSurfacePackageMissing> =>
          Result.fail({ _tag: 'VersionSurfacePackageMissing', path: unnamed.path }),
      ),
      Match.tag(
        'SurfaceUnknown',
        (unknown): Result.Result<never, VersionUnknownPackage> =>
          Result.fail({ _tag: 'VersionUnknownPackage', package: unknown.package }),
      ),
      Match.tag(
        'Unstarted',
        (unstarted): Result.Result<never, VersionFirstVersionRequired> =>
          Result.fail({ _tag: 'VersionFirstVersionRequired', package: unstarted.package, path: unstarted.path }),
      ),
      Match.tag('Pending', () => Result.succeed(PnpmAdmitted.make({}))),
      Match.tag('Idle', () => Result.succeed(PnpmNothingPending.make({}))),
      Match.exhaustive,
    ),
)
