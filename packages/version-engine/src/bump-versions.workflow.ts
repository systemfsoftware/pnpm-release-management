import { Workflow } from '@systemfsoftware/effect-cell-types'
import {
  Count,
  DecisionTypeId,
  PackageName,
  PackageVersion,
  RelativePath,
  ReleaseTag,
  type VersionTagTaken,
} from '@systemfsoftware/release-language'
import * as Match from 'effect/Match'
import * as Result from 'effect/Result'
import * as S from 'effect/Schema'
import { BumpCommand } from './bump.schema.js'

export class VersionBumped extends S.TaggedClass<VersionBumped>()(
  'VersionBumped',
  {
    version: PackageVersion,
    moved: S.Array(PackageName),
    changelogs: S.Array(RelativePath),
  },
) {
  readonly [DecisionTypeId] = DecisionTypeId
}

export class VersionConsumed extends S.TaggedClass<VersionConsumed>()(
  'VersionConsumed',
  {
    consumed: Count,
  },
) {
  readonly [DecisionTypeId] = DecisionTypeId
}

export class VersionIdle extends S.TaggedClass<VersionIdle>()(
  'VersionIdle',
  {
    pending: Count,
  },
) {
  readonly [DecisionTypeId] = DecisionTypeId
}

export type VersionDecision = VersionBumped | VersionConsumed | VersionIdle

const NoIntentsCase = S.TaggedStruct('NoIntents', { pending: Count })
const OnlyNoneCase = S.TaggedStruct('OnlyNone', { count: Count })
const TagTakenCase = S.TaggedStruct('TagTaken', { tag: ReleaseTag })
const BumpedCase = S.TaggedStruct('Bumped', {
  version: PackageVersion,
  moved: S.Array(PackageName),
  changelogs: S.Array(RelativePath),
})

type BumpCase =
  | S.Schema.Type<typeof NoIntentsCase>
  | S.Schema.Type<typeof OnlyNoneCase>
  | S.Schema.Type<typeof TagTakenCase>
  | S.Schema.Type<typeof BumpedCase>

const CORE_PATTERN = /^(\d+)\.(\d+)\.(\d+)/
const CORE_WIDTH = 12

const coreKeyOf = (version: string): string => {
  const hit = CORE_PATTERN.exec(version)
  if (hit === null) return '0'.repeat(CORE_WIDTH * 3)
  return hit.slice(1, 4).map((part) => part.padStart(CORE_WIDTH, '0')).join('')
}

const highestCoreOf = (
  versions: ReadonlyArray<PackageVersion>,
): PackageVersion | undefined => [...versions].sort((left, right) => coreKeyOf(right).localeCompare(coreKeyOf(left)))[0]

const bumpCaseOf = (command: BumpCommand): BumpCase => {
  const [taken] = command.taken
  if (taken !== undefined) return TagTakenCase.make({ tag: taken })
  if (command.intentCount === 0) return NoIntentsCase.make({ pending: command.intentCount })
  const version = highestCoreOf(command.released.map((release) => release.newVersion))
  if (version === undefined) return OnlyNoneCase.make({ count: command.intentCount })
  return BumpedCase.make({
    version,
    moved: command.released.map((release) => release.name),
    changelogs: [...command.changelogs],
  })
}

export const bumpVersions: Workflow.Workflow<
  BumpCommand,
  VersionDecision,
  VersionTagTaken
> = Workflow.make(
  BumpCommand,
  (
    command,
  ): Result.Result<
    VersionDecision,
    VersionTagTaken
  > =>
    Match.value(bumpCaseOf(command)).pipe(
      Match.tag(
        'NoIntents',
        (none) => Result.succeed(VersionIdle.make({ pending: none.pending })),
      ),
      Match.tag(
        'OnlyNone',
        (none) => Result.succeed(VersionConsumed.make({ consumed: none.count })),
      ),
      Match.tag(
        'TagTaken',
        (taken): Result.Result<never, VersionTagTaken> => Result.fail({ _tag: 'VersionTagTaken', tag: taken.tag }),
      ),
      Match.tag(
        'Bumped',
        (bumped) =>
          Result.succeed(VersionBumped.make({
            version: bumped.version,
            moved: [...bumped.moved],
            changelogs: [...bumped.changelogs],
          })),
      ),
      Match.exhaustive,
    ),
)
