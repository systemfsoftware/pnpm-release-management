import * as Result from 'effect/Result'
import type { Channel, ChannelRefusal } from './Channel.schema.js'
import type { ReleaseConfig } from './Config.schema.js'
import { GitRef } from './Workspace.schema.js'

export const BETA_BRANCH = GitRef.make('beta')
export const BETA_LAND_BRANCH = GitRef.make('changeset-release/land-beta')
export const BETA_SYNC_BRANCH = GitRef.make('changeset-release/sync-beta')
const BETA_RELEASE_BRANCH = GitRef.make('changeset-release/beta')

export const channelOf = (
  release: ReleaseConfig,
  runningBranch: string | undefined,
): Result.Result<Channel, ChannelRefusal> => {
  if (runningBranch === undefined || runningBranch === release.base) return Result.succeed('stable')
  if (runningBranch !== BETA_BRANCH) {
    return Result.fail({ _tag: 'ReleaseBranchUnknown', branch: runningBranch, base: release.base })
  }
  const { strategy } = release.versioning
  if (strategy !== undefined) return Result.fail({ _tag: 'BetaNeedsPnpm', strategy })
  return Result.succeed('beta')
}

export const releaseRefsOf = (
  release: ReleaseConfig,
  channel: Channel,
): { readonly base: GitRef; readonly branch: GitRef } => {
  if (channel === 'beta') return { base: BETA_BRANCH, branch: BETA_RELEASE_BRANCH }
  return { base: release.base, branch: release.branch }
}

export const isPrerelease = (version: string): boolean => version.split('+', 1).join('').includes('-')
