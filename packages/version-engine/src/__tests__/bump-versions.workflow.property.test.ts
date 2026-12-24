import { it } from '@effect/vitest'
import { Count, PackageName, PackageVersion, RelativePath, ReleaseTag } from '@systemfsoftware/release-language'
import * as Match from 'effect/Match'
import * as Result from 'effect/Result'
import * as fc from 'effect/testing/FastCheck'
import { bumpVersions } from '../bump-versions.workflow.js'
import { BumpCommand } from '../bump.schema.js'

const nameArb = fc.stringMatching(/^[a-z0-9~][a-z0-9._~-]{0,20}$/).map((name) => PackageName.make(name))

const coreArb = fc.tuple(fc.nat({ max: 20 }), fc.nat({ max: 20 }), fc.nat({ max: 20 }))

const releaseArb = fc.record({
  name: nameArb,
  core: coreArb,
  suffix: fc.constantFrom('', '-alpha.1', '-beta.0'),
})

const releasesArb = fc.uniqueArray(releaseArb, { selector: (release) => release.name, maxLength: 3 })

const intentCountArb = fc.integer({ min: 1, max: 5 })

type Drawn = { readonly name: PackageName; readonly core: readonly [number, number, number]; readonly suffix: string }

const commandOf = (releases: ReadonlyArray<Drawn>, taken: ReadonlyArray<string>, intentCount: number): BumpCommand =>
  BumpCommand.make({
    surfaces: [],
    released: releases.map((release) => ({
      name: release.name,
      newVersion: PackageVersion.make(`${release.core.join('.')}${release.suffix}`),
    })),
    taken: taken.map((tag) => ReleaseTag.make(tag)),
    changelogs: releases.map((release) => RelativePath.make(`${release.name}/CHANGELOG.md`)),
    intentCount: Count.make(intentCount),
  })

const coreOrder = (left: Drawn, right: Drawn): number =>
  right.core[0] - left.core[0] || right.core[1] - left.core[1] || right.core[2] - left.core[2]

it.prop('∀cmd_BumpVersions_≡IdleZero', [releasesArb], ([releases]) => {
  const outcome = bumpVersions(commandOf(releases, [], 0))
  if (Result.isFailure(outcome)) return false
  return Match.value(outcome.success).pipe(
    Match.tag('VersionIdle', (idle) => idle.pending === 0),
    Match.orElse(() => false),
  )
})

it.prop('∀cmd_BumpVersions_≡ConsumedNone', [intentCountArb], ([intentCount]) => {
  const outcome = bumpVersions(commandOf([], [], intentCount))
  if (Result.isFailure(outcome)) return false
  return Match.value(outcome.success).pipe(
    Match.tag('VersionConsumed', (consumed) => consumed.consumed === intentCount),
    Match.orElse(() => false),
  )
})

it.prop('∀cmd_BumpVersions_⊥TakenSucceeds', [releasesArb, nameArb, intentCountArb], (
  [releases, name, intentCount],
) => {
  const tag = `${name}@v1.0.0`
  const outcome = bumpVersions(commandOf(releases, [tag], intentCount))
  if (Result.isSuccess(outcome)) return false
  return outcome.failure.tag === tag
})

it.prop('∀cmd_BumpVersions_≡HighestCore', [releasesArb, intentCountArb], ([releases, intentCount]) => {
  fc.pre(releases.length > 0)
  const outcome = bumpVersions(commandOf(releases, [], intentCount))
  if (Result.isFailure(outcome)) return false
  const [top] = [...releases].sort(coreOrder)
  return Match.value(outcome.success).pipe(
    Match.tag('VersionBumped', (bumped) =>
      bumped.version.split('-')[0] === top?.core.join('.') &&
      bumped.moved.join(',') === releases.map((release) => release.name).join(',') &&
      bumped.changelogs.length === releases.length),
    Match.orElse(() => false),
  )
})
