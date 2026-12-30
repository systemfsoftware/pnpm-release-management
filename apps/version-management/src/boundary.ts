import { resolveWorkspaceRoot } from '@systemfsoftware/cli-adapter'
import { GitLive } from '@systemfsoftware/git-adapter'
import { PnpmPortLive } from '@systemfsoftware/pnpm-adapter'
import { RelativePath, type ReleaseConfig, ReleaseConfigStore, type RepoRoot } from '@systemfsoftware/release-language'
import { type PinRootManifestInput, ROOT_MANIFEST } from '@systemfsoftware/version-engine'
import { ChangesetStoreLive, SurfaceStoreLive, WorkspaceStoreLive } from '@systemfsoftware/workspace-adapter'
import { Effect, Layer, Option } from 'effect'
import * as S from 'effect/Schema'
import type { ManifestPathRefused, SyncActionMissing, SyncActionUnknown } from './refusal.schema.js'

export interface Workspace {
  readonly root: RepoRoot
  readonly release: ReleaseConfig
}

export const syncActionOf = (
  subcommand: Option.Option<string>,
): Effect.Effect<'check', SyncActionMissing | SyncActionUnknown> =>
  Effect.gen(function*() {
    const action = Option.getOrUndefined(subcommand)
    if (action === undefined) {
      return yield* Effect.fail<SyncActionMissing>({ _tag: 'SyncActionMissing' })
    }
    if (action === 'check') return 'check' as const
    return yield* Effect.fail<SyncActionUnknown>({ _tag: 'SyncActionUnknown', given: action })
  })

const releaseOf = (root: RepoRoot) =>
  Effect.gen(function*() {
    const configs = yield* ReleaseConfigStore
    return yield* configs.loadConfig(root)
  })

export const workspaceOf = (flag: Option.Option<string>) =>
  Effect.gen(function*() {
    const root = yield* resolveWorkspaceRoot(flag)
    const release = yield* releaseOf(root)
    return { root, release }
  })

export const syncWorkspaceOf = (
  flag: Option.Option<string>,
  subcommand: Option.Option<string>,
) =>
  Effect.gen(function*() {
    const root = yield* resolveWorkspaceRoot(flag)
    yield* syncActionOf(subcommand)
    const release = yield* releaseOf(root)
    return { root, release }
  })

export const storesOf = (workspace: Workspace) =>
  Layer.mergeAll(
    WorkspaceStoreLive(workspace.root),
    SurfaceStoreLive(workspace.root),
    PnpmPortLive(workspace.root),
    GitLive,
    ChangesetStoreLive({ root: workspace.root, changesetDir: workspace.release.changesetDir }),
  )

export const pinRequestOf = (
  release: ReleaseConfig,
  flags: {
    readonly manifest: Option.Option<string>
    readonly version: Option.Option<string>
    readonly dryRun: boolean
  },
): Effect.Effect<PinRootManifestInput, ManifestPathRefused> =>
  Effect.gen(function*() {
    const named = Option.getOrUndefined(flags.manifest)
    let manifest: RelativePath = release.distribution?.launcherManifest ?? ROOT_MANIFEST
    if (named !== undefined) {
      manifest = yield* S.decodeUnknownEffect(RelativePath)(named).pipe(
        Effect.mapError((): ManifestPathRefused => ({ _tag: 'ManifestPathRefused', given: named })),
      )
    }
    const fromEnvironment = yield* Effect.sync(() => process.env['VERSION'])
    return {
      manifest,
      requestedVersion: Option.getOrUndefined(flags.version) ?? fromEnvironment,
      suffixes: release.distribution?.targets.map((target) => target.suffix),
      dryRun: flags.dryRun,
    }
  })
