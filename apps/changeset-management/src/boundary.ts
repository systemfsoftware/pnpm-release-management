import { resolveWorkspaceRoot } from '@systemfsoftware/cli-adapter'
import {
  BETA_BRANCH,
  BETA_SYNC_BRANCH,
  type Gate,
  GitRef,
  type ReleaseConfig,
  ReleaseConfigStore,
  type RepoRoot,
  type TaskName,
} from '@systemfsoftware/release-language'
import { ChangesetStoreLive, WorkspaceStoreLive } from '@systemfsoftware/workspace-adapter'
import { Effect, Layer, Option } from 'effect'
import * as S from 'effect/Schema'
import type { BaseRefInvalid, BaseRefMissing } from './boundary.schema.js'

export interface Workspace {
  readonly root: RepoRoot
  readonly release: ReleaseConfig
}

export const workspaceOf = (config: Option.Option<string>) =>
  Effect.gen(function*() {
    const root = yield* resolveWorkspaceRoot(config)
    const store = yield* ReleaseConfigStore
    const release = yield* store.loadConfig(root)
    return { root, release }
  })

export const storesOf = (workspace: Workspace) =>
  Layer.mergeAll(
    WorkspaceStoreLive(workspace.root),
    ChangesetStoreLive({ root: workspace.root, changesetDir: workspace.release.changesetDir }),
  )

const hasBetaChannel = (release: ReleaseConfig): boolean => release.versioning.strategy === undefined

export const refusesPrereleases = (release: ReleaseConfig, targetBranch: string | undefined): boolean => {
  if (!hasBetaChannel(release)) return false
  return targetBranch === undefined || targetBranch === '' || targetBranch === release.base
}

export const isBetaSync = (
  release: ReleaseConfig,
  targetBranch: string | undefined,
  headBranch: string | undefined,
): boolean => hasBetaChannel(release) && targetBranch === BETA_BRANCH && headBranch === BETA_SYNC_BRANCH

export const taskOf = (gate: Gate): TaskName | undefined => {
  if (gate.strategy === 'turbo') return gate.task
  return undefined
}

export const baseRefOf = (
  positional: Option.Option<string>,
  flag: Option.Option<string>,
): Effect.Effect<GitRef, BaseRefMissing | BaseRefInvalid> =>
  Option.match(Option.orElse(positional, () => flag), {
    onNone: () => Effect.fail<BaseRefMissing>({ _tag: 'BaseRefMissing' }),
    onSome: (given) =>
      S.decodeUnknownEffect(GitRef)(given).pipe(
        Effect.mapError((): BaseRefInvalid => ({ _tag: 'BaseRefInvalid', given })),
      ),
  })
