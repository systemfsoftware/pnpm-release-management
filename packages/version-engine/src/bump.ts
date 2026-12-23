import { Cell } from '@systemfsoftware/effect-cell-types'
import {
  type ChangelogRefusal,
  ChangelogStore,
  ChangesetsPort,
  ChangesetStore,
  type IntentRefusal,
  type Member,
  memberChangelogPathOf,
  type MemberRefusal,
  type PackageName,
  type PackageVersion,
  type PlannedRelease,
  type RelativePath,
  SurfaceStore,
  VersionCargoPackageMissing,
  type VersionRefusal,
  type VersionTagTaken,
  VersionUnknownPackage,
  WorkspaceStore,
} from '@systemfsoftware/release-language'
import { Effect, HashSet } from 'effect'
import * as Match from 'effect/Match'
import * as Result from 'effect/Result'
import { deriveBump, rootBulletsOf, summaryForPackage } from './bump-derive.js'
import type { VersionBumped, VersionDecision } from './bump-versions.workflow.js'
import { bumpVersions } from './bump-versions.workflow.js'
import {
  BumpCommand,
  type BumpInput,
  type ChangesetsVersioning,
  type PnpmVersioning,
  type SurfacesVersioning,
} from './bump.schema.js'

const read = (
  request: BumpInput,
): Effect.Effect<
  BumpCommand,
  IntentRefusal | MemberRefusal | VersionRefusal,
  ChangesetStore | WorkspaceStore | SurfaceStore | ChangesetsPort
> =>
  Effect.gen(function*() {
    const workspace = yield* WorkspaceStore
    const members = yield* workspace.listMembers()
    const storage = yield* workspace.changelogStorage()
    const changelogPathOf = (member: Member, version: PackageVersion): RelativePath =>
      memberChangelogPathOf(storage, request.changelogDir, member, version)
    const known = HashSet.fromIterable(members.map((member) => member.name))
    for (const target of request.surfaces) {
      if (target.surface.kind !== 'cargo') continue
      const named = target.surface.package
      if (request.strategy === 'changesets' && named === undefined) {
        return yield* Effect.fail(VersionCargoPackageMissing.make({ path: target.file }))
      }
      if (named !== undefined && !HashSet.has(known, named)) {
        return yield* Effect.fail(VersionUnknownPackage.make({ package: named }))
      }
    }

    if (request.strategy === 'changesets') {
      const port = yield* ChangesetsPort
      const planned = yield* port.plan()
      const moved = planned.releases.map((release) => release.name)
      const changelogPaths = yield* Effect.forEach(planned.releases, (release) => {
        const member = members.find((candidate) => candidate.name === release.name)
        if (member === undefined) return Effect.fail(VersionUnknownPackage.make({ package: release.name }))
        return Effect.succeed({ name: release.name, path: changelogPathOf(member, release.newVersion) })
      })
      return BumpCommand.make({
        versioning: {
          strategy: 'changesets',
          surfaces: [...request.surfaces],
          planned: [...planned.releases],
        },
        intents: [],
        members: [...members],
        changelogDir: request.changelogDir,
        changelogStorage: storage,
        moved,
        changelogPaths,
        unknownPackage: undefined,
        malformedPath: undefined,
        intentCount: planned.changesets,
      })
    }

    const surfaces = yield* SurfaceStore
    const manifestVersion = yield* surfaces.readSurface(
      request.manifest.file,
      request.manifest.surface,
    )
    const changesets = yield* ChangesetStore
    const paths = yield* changesets.listIntents()
    const intents = yield* Effect.forEach(paths, (path) => changesets.readIntent(path))
    const derived = deriveBump({
      intents,
      members,
      manifestVersion,
      changelogPathOf,
    })
    return BumpCommand.make({
      versioning: {
        strategy: 'surfaces',
        manifest: request.manifest,
        surfaces: [...request.surfaces],
        rootChangelog: request.rootChangelog,
        manifestVersion,
        consolidated: derived.consolidated,
        consolidatedNext: derived.consolidatedNext,
      },
      intents: [...intents],
      members: [...members],
      changelogDir: request.changelogDir,
      changelogStorage: storage,
      moved: derived.moved,
      changelogPaths: derived.changelogPaths,
      unknownPackage: derived.unknownPackage,
      malformedPath: derived.malformedPath,
      intentCount: derived.intentCount,
    })
  })

const plannedSummaryOf = (
  planned: ReadonlyArray<PlannedRelease>,
  name: PackageName,
): string => {
  const release = planned.find((candidate) => candidate.name === name)
  if (release === undefined) return ''
  return release.summary
}

const writeMemberChangelogs = (
  command: BumpCommand,
  moved: ReadonlyArray<PackageName>,
  versionOf: (name: PackageName) => PackageVersion,
  summaryOf: (name: PackageName) => string,
): Effect.Effect<void, ChangelogRefusal, ChangelogStore> =>
  Effect.gen(function*() {
    const changelogs = yield* ChangelogStore
    yield* Effect.forEach(
      command.changelogPaths.filter((entry) => moved.includes(entry.name)),
      ({ name, path }) =>
        changelogs.writeMemberChangelog({
          storage: command.changelogStorage,
          path,
          name,
          version: versionOf(name),
          summary: summaryOf(name),
        }),
      { discard: true },
    )
  })

const writeSurfaces = (
  command: BumpCommand,
  versioning: SurfacesVersioning,
  bumped: VersionBumped,
): Effect.Effect<void, VersionRefusal | ChangelogRefusal, SurfaceStore | ChangelogStore> =>
  Effect.gen(function*() {
    const surfaces = yield* SurfaceStore
    const changelogs = yield* ChangelogStore
    yield* surfaces.writeSurface(
      versioning.manifest.file,
      versioning.manifest.surface,
      bumped.version,
    )
    yield* Effect.forEach(
      versioning.surfaces,
      (surface) => surfaces.writeSurface(surface.file, surface.surface, bumped.version),
      { discard: true },
    )
    if (versioning.rootChangelog !== undefined) {
      yield* changelogs.appendReleaseSummary({
        path: versioning.rootChangelog,
        version: bumped.version,
        summary: rootBulletsOf(command.intents),
      })
    }
    yield* writeMemberChangelogs(
      command,
      bumped.moved,
      () => bumped.version,
      (name) => summaryForPackage(command.intents, name),
    )
  })

const writeChangesets = (
  command: BumpCommand,
  versioning: ChangesetsVersioning,
  bumped: VersionBumped,
): Effect.Effect<void, VersionRefusal | ChangelogRefusal, SurfaceStore | ChangelogStore> =>
  Effect.gen(function*() {
    const surfaces = yield* SurfaceStore
    const versionOf = (name: PackageName): PackageVersion => {
      const release = versioning.planned.find((candidate) => candidate.name === name)
      if (release !== undefined) return release.newVersion
      const member = command.members.find((candidate) => candidate.name === name)
      if (member !== undefined) return member.manifest.version
      return bumped.version
    }
    const namedVersionOf = (named: PackageName | undefined): PackageVersion => {
      if (named === undefined) return bumped.version
      return versionOf(named)
    }
    yield* Effect.forEach(
      versioning.surfaces.flatMap((target) => {
        if (target.surface.kind === 'cargo') return [{ target, named: target.surface.package }]
        return []
      }),
      ({ target, named }) => surfaces.writeSurface(target.file, target.surface, namedVersionOf(named)),
      { discard: true },
    )
    yield* writeMemberChangelogs(
      command,
      bumped.moved,
      (name) => versionOf(name),
      (name) => plannedSummaryOf(versioning.planned, name),
    )
  })

const writePnpmSurfaces = (
  versioning: PnpmVersioning,
): Effect.Effect<void, VersionRefusal, SurfaceStore> =>
  Effect.gen(function*() {
    const surfaces = yield* SurfaceStore
    yield* Effect.forEach(
      versioning.surfaces,
      (target) => {
        const release = versioning.released.find((candidate) => candidate.name === target.surface.package)
        if (release === undefined) return Effect.void
        return Effect.asVoid(surfaces.writeSurface(target.file, target.surface, release.newVersion))
      },
      { discard: true },
    )
  })

const write = (
  output: Result.Result<VersionDecision, VersionRefusal | VersionTagTaken>,
  command: BumpCommand,
): Effect.Effect<
  VersionDecision,
  VersionRefusal | VersionTagTaken | IntentRefusal | MemberRefusal | ChangelogRefusal,
  ChangesetStore | WorkspaceStore | SurfaceStore | ChangelogStore | ChangesetsPort
> => {
  if (Result.isFailure(output)) return Effect.fail(output.failure)
  const decision = output.success
  const { versioning } = command
  if (versioning.strategy === 'pnpm') return Effect.as(writePnpmSurfaces(versioning), decision)
  if (versioning.strategy === 'changesets') {
    return Effect.gen(function*() {
      const port = yield* ChangesetsPort
      yield* port.apply()
      yield* Match.value(decision).pipe(
        Match.tag('VersionBumped', (bumped) => writeChangesets(command, versioning, bumped)),
        Match.tag('VersionConsumed', () => Effect.void),
        Match.tag('VersionIdle', () => Effect.void),
        Match.exhaustive,
      )
      return decision
    })
  }
  return Effect.gen(function*() {
    const changesets = yield* ChangesetStore
    yield* Match.value(decision).pipe(
      Match.tag('VersionBumped', (bumped) => writeSurfaces(command, versioning, bumped)),
      Match.tag('VersionConsumed', () => Effect.void),
      Match.tag('VersionIdle', () => Effect.void),
      Match.exhaustive,
    )
    yield* changesets.deleteIntents(command.intents.map((intent) => intent.path))
    return decision
  })
}

export const bumpCell: Cell.Cell<
  BumpInput,
  VersionDecision,
  IntentRefusal | MemberRefusal | VersionRefusal | VersionTagTaken | ChangelogRefusal,
  ChangesetStore | WorkspaceStore | SurfaceStore | ChangelogStore | ChangesetsPort
> = Cell.layer({
  read,
  decide: bumpVersions,
  write,
})

// The record half of a pnpm bump: the command already holds what pnpm wrote.
export const pnpmRecordCell = Cell.layer({
  read: (command: BumpCommand) => Effect.succeed(command),
  decide: bumpVersions,
  write,
})
