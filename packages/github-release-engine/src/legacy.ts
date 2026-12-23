import type {
  GitPort,
  LegacyTags,
  Member,
  PackageName,
  PackageVersion,
  RemoteName,
  TagRefusal,
} from '@systemfsoftware/release-language'
import {
  compareVersions,
  LegacyRelease,
  LegacyTagUnverified,
  ReleaseTag,
  tagOf,
} from '@systemfsoftware/release-language'
import { Effect, Option } from 'effect'

export const legacyTagOf = (legacy: LegacyTags, name: PackageName, version: PackageVersion): ReleaseTag =>
  ReleaseTag.make(legacy.tag.replaceAll('{name}', name).replaceAll('{version}', version))

const verify = (
  git: GitPort,
  remote: RemoteName,
  tag: ReleaseTag,
  member: Member,
): Effect.Effect<void, LegacyTagUnverified | TagRefusal> =>
  Effect.gen(function*() {
    const name = member.name
    const version = member.manifest.version
    const unverified = (reason: string) =>
      Effect.fail(LegacyTagUnverified.make({ tag, package: name, version, reason }))
    const tree = yield* git.tagTree(remote, tag)
    if (Option.isNone(tree)) {
      return yield* unverified(`${tag} does not resolve to a commit on ${remote}`)
    }
    const commit = tree.value.commit
    const named = tree.value.manifests.filter((tagged) => tagged.manifest.name === name)
    const [only, ...more] = named
    if (only === undefined) {
      return yield* unverified(`no package.json at ${commit} names ${name}`)
    }
    if (more.length > 0) {
      return yield* unverified(`several package.json at ${commit} name ${name}: ${named.map((t) => t.path).join(', ')}`)
    }
    if (only.manifest.private === true && member.manifest.private !== true) {
      return yield* unverified(`${only.path} at ${commit} is private`)
    }
    if (only.manifest.version !== version) {
      return yield* unverified(`${only.path} at ${commit} declares ${name}@${only.manifest.version}`)
    }
  })

export const legacyReleased = (input: {
  readonly git: GitPort
  readonly remote: RemoteName
  readonly members: ReadonlyArray<Member>
  readonly remoteTags: ReadonlyArray<ReleaseTag>
  readonly legacy: LegacyTags | undefined
}): Effect.Effect<ReadonlyArray<LegacyRelease>, LegacyTagUnverified | TagRefusal> =>
  Effect.gen(function*() {
    const legacy = input.legacy
    if (legacy === undefined) return []
    const released: Array<LegacyRelease> = []
    for (const member of input.members) {
      const version = member.manifest.version
      if (!member.publishable) continue
      if (input.remoteTags.includes(tagOf(member.name, version))) continue
      if (compareVersions(version, legacy.through) > 0) continue
      const tag = legacyTagOf(legacy, member.name, version)
      if (!input.remoteTags.includes(tag)) continue
      yield* verify(input.git, input.remote, tag, member)
      released.push(LegacyRelease.make({ tag, package: member.name, version }))
    }
    return released
  })
