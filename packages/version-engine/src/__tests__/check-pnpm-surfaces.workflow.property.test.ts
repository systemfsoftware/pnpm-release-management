import { it } from '@effect/vitest'
import { Count, PackageName, PackageVersion, RelativePath } from '@systemfsoftware/release-language'
import * as Match from 'effect/Match'
import * as Result from 'effect/Result'
import * as fc from 'effect/testing/FastCheck'
import { checkPnpmSurfaces } from '../check-pnpm-surfaces.workflow.js'
import { PnpmSurfaceCommand } from '../sync.schema.js'

const versionArb = fc.tuple(fc.nat(20), fc.nat(20), fc.nat(20))
  .map(([major, minor, patch]) => PackageVersion.make(`${major}.${minor}.${patch}`))

type Release = { name: PackageName; path: RelativePath; version: PackageVersion; found: PackageVersion }

const releaseArb = fc.oneof(
  versionArb.map((version) => ({ version, found: version })),
  fc.record({ version: versionArb, found: versionArb }),
)

const releasesArb = fc.array(releaseArb, { maxLength: 4 }).map((releases) =>
  releases.map((release, index): Release => ({
    name: PackageName.make(`pkg-${index}`),
    path: RelativePath.make(`surfaces/${index}.json`),
    version: release.version,
    found: release.found,
  }))
)

const commandOf = (releases: ReadonlyArray<Release>, members: ReadonlyArray<Release>): PnpmSurfaceCommand =>
  PnpmSurfaceCommand.make({
    entries: releases.map((release) => ({
      file: release.path,
      surface: { kind: 'json', path: release.path, package: release.name },
      found: release.found,
    })),
    members: members.map((member) => ({ name: member.name, version: member.version })),
    count: Count.make(releases.length),
  })

it.prop(
  '∀surfaces_CheckPnpm_≡DriftedExactlyWhereSurfaceDiffersFromItsPackage',
  [releasesArb],
  ([releases]) => {
    const outcome = checkPnpmSurfaces(commandOf(releases, [...releases].reverse()))
    if (Result.isFailure(outcome)) return false
    const expected = releases.filter((release) => release.found !== release.version)
      .map((release) => `${release.path} ${release.name} ${release.found} ${release.version}`)
    return Match.value(outcome.success).pipe(
      Match.tag('SyncPackagesAligned', (aligned) => expected.length === 0 && aligned.surfaces === releases.length),
      Match.tag(
        'SyncPackagesDrifted',
        (drifted) =>
          drifted.diffs.map((diff) => `${diff.path} ${diff.package} ${diff.found} ${diff.expected}`).join('\n') ===
            expected.join('\n'),
      ),
      Match.exhaustive,
    )
  },
)

it.prop(
  '∀surfaces_CheckPnpm_⊥UnknownPackageAligns',
  [releasesArb.filter((releases) => releases.length > 0)],
  ([releases]) => {
    const [first, ...others] = releases
    const outcome = checkPnpmSurfaces(commandOf(releases, others))
    if (Result.isSuccess(outcome)) return false
    return Match.value(outcome.failure).pipe(
      Match.tag('VersionUnknownPackage', (unknown) => unknown.package === first?.name),
      Match.orElse(() => false),
    )
  },
)
