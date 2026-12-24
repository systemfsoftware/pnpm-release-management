import { Count, PackageName, PackageVersion, RelativePath, VersionSurface } from '@systemfsoftware/release-language'
import * as S from 'effect/Schema'

export const SyncInput = S.Struct({
  surfaces: S.Array(S.Struct({
    file: RelativePath,
    surface: VersionSurface,
  })),
})
export type SyncInput = S.Schema.Type<typeof SyncInput>

export class PnpmSurfaceCommand extends S.TaggedClass<PnpmSurfaceCommand>()(
  'PnpmSurfaceCommand',
  {
    entries: S.Array(S.Struct({
      file: RelativePath,
      surface: VersionSurface,
      found: PackageVersion,
    })),
    members: S.Array(S.Struct({
      name: PackageName,
      version: PackageVersion,
    })),
    count: Count,
  },
) {}
