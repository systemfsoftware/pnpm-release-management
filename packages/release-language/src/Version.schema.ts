import * as S from 'effect/Schema'
import { PackageName, PackageVersion, RelativePath, ReleaseTag } from './Workspace.schema.js'

export const VersionIntentMalformed = S.TaggedStruct('VersionIntentMalformed', {
  path: RelativePath,
})
export type VersionIntentMalformed = S.Schema.Type<
  typeof VersionIntentMalformed
>

export const VersionUnknownPackage = S.TaggedStruct('VersionUnknownPackage', {
  package: PackageName,
})
export type VersionUnknownPackage = S.Schema.Type<typeof VersionUnknownPackage>

export const VersionSurfaceMissing = S.TaggedStruct('VersionSurfaceMissing', {
  path: RelativePath,
})
export type VersionSurfaceMissing = S.Schema.Type<typeof VersionSurfaceMissing>

export const VersionLockStale = S.TaggedStruct('VersionLockStale', {
  path: RelativePath,
})
export type VersionLockStale = S.Schema.Type<typeof VersionLockStale>

export const RootManifestUnwritable = S.TaggedStruct(
  'RootManifestUnwritable',
  {
    path: RelativePath,
  },
)
export type RootManifestUnwritable = S.Schema.Type<
  typeof RootManifestUnwritable
>

export const VersionRefusal = S.Union([
  VersionIntentMalformed,
  VersionUnknownPackage,
  VersionSurfaceMissing,
  VersionLockStale,
  RootManifestUnwritable,
])
export type VersionRefusal = S.Schema.Type<typeof VersionRefusal>

export const VersionSurfacePackageMissing = S.TaggedStruct(
  'VersionSurfacePackageMissing',
  {
    path: RelativePath,
  },
)
export type VersionSurfacePackageMissing = S.Schema.Type<
  typeof VersionSurfacePackageMissing
>

export const VersionPnpmTooOld = S.TaggedStruct('VersionPnpmTooOld', {
  found: PackageVersion,
  required: PackageVersion,
})
export type VersionPnpmTooOld = S.Schema.Type<typeof VersionPnpmTooOld>

export const VersionChangelogStorageRequired = S.TaggedStruct('VersionChangelogStorageRequired', {
  path: RelativePath,
})
export type VersionChangelogStorageRequired = S.Schema.Type<typeof VersionChangelogStorageRequired>

export const VersionFirstVersionRequired = S.TaggedStruct('VersionFirstVersionRequired', {
  package: PackageName,
  path: RelativePath,
})
export type VersionFirstVersionRequired = S.Schema.Type<typeof VersionFirstVersionRequired>

export const PnpmFailed = S.TaggedStruct('PnpmFailed', {
  command: S.String,
  reason: S.String,
})
export type PnpmFailed = S.Schema.Type<typeof PnpmFailed>

export const VersionTagTaken = S.TaggedStruct('VersionTagTaken', { tag: ReleaseTag })
export type VersionTagTaken = S.Schema.Type<typeof VersionTagTaken>

// Why a pnpm version step stops, beyond what every version step can refuse.
export const PnpmRefusal = S.Union([
  VersionSurfacePackageMissing,
  VersionPnpmTooOld,
  VersionChangelogStorageRequired,
  VersionFirstVersionRequired,
  VersionTagTaken,
  PnpmFailed,
])
export type PnpmRefusal = S.Schema.Type<typeof PnpmRefusal>
