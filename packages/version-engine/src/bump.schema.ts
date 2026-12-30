import {
  Count,
  PackageName,
  PackageVersion,
  RelativePath,
  ReleaseTag,
  VersionSurface,
} from '@systemfsoftware/release-language'
import * as S from 'effect/Schema'

export const VersionTarget = S.Struct({
  file: RelativePath,
  surface: VersionSurface,
})

export class BumpCommand extends S.TaggedClass<BumpCommand>()(
  'BumpCommand',
  {
    surfaces: S.Array(VersionTarget),
    released: S.Array(S.Struct({ name: PackageName, newVersion: PackageVersion })),
    taken: S.Array(ReleaseTag),
    changelogs: S.Array(RelativePath),
    intentCount: Count,
  },
) {}
