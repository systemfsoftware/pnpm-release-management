import { type Channel, RelativePath, type ReleaseConfig, type VersionSurface } from '@systemfsoftware/release-language'
import type { PnpmBumpInput } from './pnpm.schema.js'

interface VersionTarget {
  readonly file: RelativePath
  readonly surface: VersionSurface
}

export const ROOT_MANIFEST: RelativePath = RelativePath.make('package.json')

export const surfaceTargetsOf = (
  release: ReleaseConfig,
): ReadonlyArray<VersionTarget> =>
  release.versioning.surfaces.flatMap((surface): ReadonlyArray<VersionTarget> => {
    if (surface.kind !== 'toml') return [{ file: surface.path, surface }]
    const path = surface.path
    if (path === undefined) return []
    return [{ file: path, surface }]
  })

export const bumpInputOf = (release: ReleaseConfig, channel: Channel = 'stable'): PnpmBumpInput => ({
  channel,
  surfaces: surfaceTargetsOf(release),
})
