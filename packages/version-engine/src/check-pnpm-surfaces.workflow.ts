import { Workflow } from '@systemfsoftware/effect-cell-types'
import {
  Count,
  DecisionTypeId,
  PackageName,
  PackageVersion,
  RelativePath,
  type VersionSurfacePackageMissing,
  type VersionUnknownPackage,
} from '@systemfsoftware/release-language'
import * as Match from 'effect/Match'
import * as Result from 'effect/Result'
import * as S from 'effect/Schema'
import { PnpmSurfaceCommand } from './sync.schema.js'

export const PackageDrift = S.Struct({
  path: RelativePath,
  found: PackageVersion,
  package: PackageName,
  expected: PackageVersion,
})
export type PackageDrift = S.Schema.Type<typeof PackageDrift>

export class SyncPackagesAligned extends S.TaggedClass<SyncPackagesAligned>()(
  'SyncPackagesAligned',
  {
    surfaces: Count,
  },
) {
  readonly [DecisionTypeId] = DecisionTypeId
}

export class SyncPackagesDrifted extends S.TaggedClass<SyncPackagesDrifted>()(
  'SyncPackagesDrifted',
  {
    diffs: S.NonEmptyArray(PackageDrift),
  },
) {
  readonly [DecisionTypeId] = DecisionTypeId
}

export type PackageCheck = SyncPackagesAligned | SyncPackagesDrifted

export type PnpmSurfaceRefused = VersionSurfacePackageMissing | VersionUnknownPackage

const UnnamedCase = S.TaggedStruct('Unnamed', { path: RelativePath })
const UnknownCase = S.TaggedStruct('Unknown', { package: PackageName })
const DriftedCase = S.TaggedStruct('Drifted', { diffs: S.NonEmptyArray(PackageDrift) })
const AlignedCase = S.TaggedStruct('Aligned', { count: Count })

type PnpmSurfaceCase =
  | S.Schema.Type<typeof UnnamedCase>
  | S.Schema.Type<typeof UnknownCase>
  | S.Schema.Type<typeof DriftedCase>
  | S.Schema.Type<typeof AlignedCase>

const caseOf = (command: PnpmSurfaceCommand): PnpmSurfaceCase => {
  const diffs: Array<PackageDrift> = []
  for (const entry of command.entries) {
    const named = entry.surface.package
    if (named === undefined) return UnnamedCase.make({ path: entry.file })
    const member = command.members.find((candidate) => candidate.name === named)
    if (member === undefined) return UnknownCase.make({ package: named })
    if (entry.found !== member.version) {
      diffs.push({ path: entry.file, found: entry.found, package: named, expected: member.version })
    }
  }
  const [first, ...rest] = diffs
  if (first === undefined) return AlignedCase.make({ count: command.count })
  return DriftedCase.make({ diffs: [first, ...rest] })
}

export const checkPnpmSurfaces: Workflow.Workflow<PnpmSurfaceCommand, PackageCheck, PnpmSurfaceRefused> = Workflow.make(
  PnpmSurfaceCommand,
  (command): Result.Result<PackageCheck, PnpmSurfaceRefused> =>
    Match.value(caseOf(command)).pipe(
      Match.tag(
        'Unnamed',
        (unnamed): Result.Result<never, VersionSurfacePackageMissing> =>
          Result.fail({ _tag: 'VersionSurfacePackageMissing', path: unnamed.path }),
      ),
      Match.tag(
        'Unknown',
        (unknown): Result.Result<never, VersionUnknownPackage> =>
          Result.fail({ _tag: 'VersionUnknownPackage', package: unknown.package }),
      ),
      Match.tag('Drifted', (drifted) => Result.succeed(SyncPackagesDrifted.make({ diffs: drifted.diffs }))),
      Match.tag('Aligned', (aligned) => Result.succeed(SyncPackagesAligned.make({ surfaces: aligned.count }))),
      Match.exhaustive,
    ),
)
