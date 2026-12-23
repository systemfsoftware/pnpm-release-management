import { type ManifestChange, pnpmReleaseOf, ReleasedManifest } from '@systemfsoftware/changeset-engine'
import { ChangesetsPortLive } from '@systemfsoftware/changesets-adapter'
import { Cell } from '@systemfsoftware/effect-cell-types'
import { changesBetween, fileAt, inWorktreeAt, stagedDivergence, takeFrom } from '@systemfsoftware/process-adapter'
import {
  ChangesetStore,
  type CommitSha,
  ledgerPathOf,
  PackageVersion,
  RelativePath,
  type ReleaseCandidate,
  type ReleaseConfig,
  ReleaseConfigStore,
  releaseCreatedPaths,
  ReleaseReplayPort,
  type ReplayOutcome,
  type RepoRoot,
  SurfaceStore,
  WorkspaceStore,
} from '@systemfsoftware/release-language'
import { bumpCell, type BumpInput, bumpInputOf, type PnpmBumpInput } from '@systemfsoftware/version-engine'
import {
  ChangelogStoreLive,
  ChangesetStoreLive,
  SurfaceStoreLive,
  WorkspaceStoreLive,
} from '@systemfsoftware/workspace-adapter'
import { Cause, Effect, Exit, HashSet, Layer } from 'effect'
import { FileSystem } from 'effect/FileSystem'
import { Path } from 'effect/Path'
import * as S from 'effect/Schema'
import type { ChildProcessSpawner } from 'effect/unstable/process/ChildProcessSpawner'

const ROOT_DIR = RelativePath.make('.')

const unreplayed = (reason: string): ReplayOutcome => ({ _tag: 'ReleaseUnreplayed', reason })

const rootChangelogOf = (versioning: ReleaseConfig['versioning']): RelativePath | undefined => {
  if (versioning.strategy === 'surfaces') return versioning.changelog
  return undefined
}

const storesAt = (root: RepoRoot, release: ReleaseConfig) =>
  Layer.mergeAll(
    WorkspaceStoreLive(root),
    SurfaceStoreLive(root),
    ChangelogStoreLive(root),
    ChangesetsPortLive({ root, base: release.base }),
    ChangesetStoreLive({ root, changesetDir: release.changesetDir }),
  )

const setAside = (root: RepoRoot, consumed: ReadonlyArray<RelativePath>) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem
    const path = yield* Path
    const store = yield* ChangesetStore
    const others = (yield* store.listIntents()).filter((intent) => !consumed.includes(intent))
    return yield* Effect.forEach(others, (intent) =>
      Effect.gen(function*() {
        const file = path.join(root, intent)
        const text = yield* fs.readFileString(file)
        yield* fs.remove(file)
        return { file, text }
      }))
  })

const restore = (aside: ReadonlyArray<{ readonly file: string; readonly text: string }>) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem
    yield* Effect.forEach(aside, (entry) => fs.writeFileString(entry.file, entry.text), { discard: true })
  })

const bumpedAt = (
  root: RepoRoot,
  release: ReleaseConfig,
  request: BumpInput,
  consumed: ReadonlyArray<RelativePath>,
) =>
  Effect.gen(function*() {
    const aside = yield* setAside(root, consumed)
    yield* Cell.run(Cell.provide(bumpCell, storesAt(root, release)), request)
    yield* restore(aside)
    const workspace = yield* WorkspaceStore
    return releaseCreatedPaths(
      yield* workspace.changelogStorage(),
      release.changelogDir,
      yield* workspace.listMembers(),
      rootChangelogOf(release.versioning),
    )
  }).pipe(Effect.provide(storesAt(root, release)))

const manifestAt = (dir: RepoRoot, commit: CommitSha, file: RelativePath) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem
    const path = yield* Path
    const after = yield* fileAt(dir, commit, file)
    if (after === undefined) return undefined
    const before = yield* fs.readFileString(path.join(dir, file))
    const decode = S.decodeUnknownEffect(ReleasedManifest)
    return { before: yield* decode(before), after: yield* decode(after) }
  })

const manifestPathOf = (dir: RelativePath): RelativePath => {
  if (dir === ROOT_DIR) return RelativePath.make('package.json')
  return RelativePath.make(`${dir}/package.json`)
}

// The root is a package too when it has a name, though a workspace listing leaves it out.
const manifestChangesAt = (dir: RepoRoot, commit: CommitSha) =>
  Effect.gen(function*() {
    const workspace = yield* WorkspaceStore
    const members = yield* workspace.listMembers()
    const dirs = HashSet.fromIterable([ROOT_DIR, ...members.map((member) => member.dir)])
    const changes: Array<ManifestChange> = []
    for (const member of dirs) {
      const manifest = yield* manifestAt(dir, commit, manifestPathOf(member))
      if (manifest !== undefined) changes.push({ dir: member, ...manifest })
    }
    return changes
  })

// pnpm asks npm what is published, so its version step cannot be replayed; the commit is judged by what it holds.
const verifiedAt = (
  dir: RepoRoot,
  release: ReleaseConfig,
  request: PnpmBumpInput,
  candidate: ReleaseCandidate,
) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem
    const path = yield* Path
    const store = yield* ChangesetStore
    const surfaces = yield* SurfaceStore
    const ledger = ledgerPathOf(release.changesetDir)
    const ledgerBefore = yield* fs.readFileString(path.join(dir, ledger)).pipe(Effect.orElseSucceed(() => ''))
    const verdict = pnpmReleaseOf({
      changesetDir: release.changesetDir,
      changes: yield* changesBetween(dir, candidate.parent, candidate.commit),
      manifests: yield* manifestChangesAt(dir, candidate.commit),
      consumed: yield* Effect.forEach(candidate.consumed, (intent) => store.readIntent(intent)),
      ledgerBefore,
      ledgerAfter: (yield* fileAt(dir, candidate.commit, ledger)) ?? '',
    })
    for (const target of request.surfaces) {
      const moved = verdict.released.find((entry) => entry.name === target.surface.package)
      if (moved === undefined) continue
      yield* surfaces.writeSurface(
        target.file,
        target.surface,
        yield* S.decodeUnknownEffect(PackageVersion)(moved.version),
      )
    }
    yield* Effect.forEach(verdict.removed, (intent) => fs.remove(path.join(dir, intent)), { discard: true })
    yield* takeFrom(dir, candidate.commit, verdict.taken)
    return verdict.taken
  }).pipe(Effect.provide(storesAt(dir, release)))

const writtenAt = (dir: RepoRoot, candidate: ReleaseCandidate) =>
  Effect.gen(function*() {
    const configs = yield* ReleaseConfigStore
    const release = yield* configs.loadConfig(dir)
    const request = bumpInputOf(release)
    if (request.strategy === 'pnpm') return yield* verifiedAt(dir, release, request, candidate)
    return yield* bumpedAt(dir, release, request, candidate.consumed)
  })

const replayIn = (dir: RepoRoot, candidate: ReleaseCandidate) =>
  Effect.gen(function*() {
    const written = yield* Effect.exit(writtenAt(dir, candidate))
    return yield* Exit.match(written, {
      onFailure: (cause) => Effect.succeed(unreplayed(Cause.pretty(cause))),
      onSuccess: (created) =>
        Effect.map(
          stagedDivergence(dir, created, candidate.commit),
          (divergent): ReplayOutcome => ({ _tag: 'ReleaseReplayed', divergent }),
        ),
    })
  })

export const ReleaseReplayLive: Layer.Layer<
  ReleaseReplayPort,
  never,
  ReleaseConfigStore | FileSystem | Path | ChildProcessSpawner
> = Layer.effect(
  ReleaseReplayPort,
  Effect.gen(function*() {
    const services = yield* Effect.context<ReleaseConfigStore | FileSystem | Path | ChildProcessSpawner>()
    return {
      replay: (root, candidate) =>
        inWorktreeAt(root, candidate.parent, (dir) => replayIn(dir, candidate)).pipe(Effect.provide(services)),
    }
  }),
)
