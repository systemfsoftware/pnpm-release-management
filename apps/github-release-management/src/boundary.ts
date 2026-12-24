import { resolveWorkspaceRoot, type WorkspaceRootNotAbsolute } from '@systemfsoftware/cli-adapter'
import {
  type BetaRequest,
  GithubReleaseRequest,
  PlanRequest,
  PullRequestRequest,
  TagRequest,
} from '@systemfsoftware/github-release-engine'
import {
  BETA_BRANCH,
  type Channel,
  channelOf,
  type ConfigRefusal,
  ledgerPathOf,
  RelativePath,
  type ReleaseConfig,
  ReleaseConfigStore,
  releaseRefsOf,
  RemoteName,
  type RepoRoot,
} from '@systemfsoftware/release-language'
import { Effect, type FileSystem, Option, Path } from 'effect'
import * as S from 'effect/Schema'
import { InvalidFlags } from './boundary.schema.js'

export const CHANGESET_FALLBACK: RelativePath = RelativePath.make('.changeset')

export interface Workspace {
  readonly root: RepoRoot
  readonly config: ReleaseConfig
}

export const workspaceOf = (
  flag: Option.Option<string>,
): Effect.Effect<
  Workspace,
  ConfigRefusal | WorkspaceRootNotAbsolute,
  FileSystem.FileSystem | Path.Path | ReleaseConfigStore
> =>
  Effect.gen(function*() {
    const root = yield* resolveWorkspaceRoot(flag)
    const configs = yield* ReleaseConfigStore
    const config = yield* configs.loadConfig(root)
    return { root, config }
  })

const decodeFlags = <A, E extends { readonly message: string }>(
  decode: Effect.Effect<A, E>,
): Effect.Effect<A, InvalidFlags> =>
  decode.pipe(Effect.mapError((issue) => InvalidFlags.make({ reason: issue.message })))

const channelAt = (workspace: Workspace, runningBranch: string | undefined) =>
  Effect.fromResult(channelOf(workspace.config, runningBranch))

export interface PlanFlags {
  readonly deferred: string | undefined
  readonly remote: string | undefined
  readonly runningBranch: string | undefined
}

export const planRequestOf = (workspace: Workspace, flags: PlanFlags) =>
  Effect.andThen(
    channelAt(workspace, flags.runningBranch),
    decodeFlags(
      S.decodeUnknownEffect(PlanRequest)({
        deferred: flags.deferred,
        remote: flags.remote,
        changelogDir: workspace.config.changelogDir,
        legacyTags: workspace.config.legacyTags,
        privatePackages: workspace.config.privatePackages,
        plannedByPnpm: workspace.config.versioning.strategy === undefined,
      }),
    ),
  )

export interface TagFlags {
  readonly captured: string | undefined
  readonly capturedFile: string | undefined
  readonly exclude: string | undefined
  readonly output: string | undefined
  readonly remote: string | undefined
  readonly dryRun: boolean
  readonly json: boolean
}

export const tagRequestOf = (workspace: Workspace, flags: TagFlags) =>
  decodeFlags(
    S.decodeUnknownEffect(TagRequest)({
      captured: flags.captured,
      capturedFile: flags.capturedFile,
      exclude: flags.exclude,
      output: flags.output,
      remote: flags.remote,
      dryRun: flags.dryRun,
      json: flags.json,
      changelogDir: workspace.config.changelogDir,
      legacyTags: workspace.config.legacyTags,
      privatePackages: workspace.config.privatePackages,
    }),
  )

export interface ReleaseFlags {
  readonly captured: string | undefined
  readonly capturedFile: string | undefined
  readonly assert: boolean
  readonly dryRun: boolean
}

export const releaseRequestOf = (workspace: Workspace, flags: ReleaseFlags) =>
  decodeFlags(
    S.decodeUnknownEffect(GithubReleaseRequest)({
      captured: flags.captured,
      capturedFile: flags.capturedFile,
      assert: flags.assert,
      dryRun: flags.dryRun,
      changelogDir: workspace.config.changelogDir,
      legacyTags: workspace.config.legacyTags,
      privatePackages: workspace.config.privatePackages,
    }),
  )

export interface PullRequestFlags {
  readonly title: string | undefined
  readonly body: string | undefined
  readonly bodyFile: string | undefined
  readonly base: string | undefined
  readonly branch: string | undefined
  readonly runningBranch: string | undefined
}

const rootChangelogOf = (versioning: ReleaseConfig['versioning']): RelativePath | undefined => {
  if (versioning.strategy === 'surfaces') return versioning.changelog
  if (versioning.strategy === undefined) return RelativePath.make('CHANGELOG.md')
  return undefined
}

const pnpmLedgerOf = (config: ReleaseConfig): RelativePath | undefined => {
  if (config.versioning.strategy === undefined) return ledgerPathOf(config.changesetDir)
  return undefined
}

const pullRequestTitleOf = (
  config: ReleaseConfig,
  channel: Channel,
  given: string | undefined,
): string => {
  if (given !== undefined) return given
  if (channel === 'beta') return `${config.pr.title} (beta)`
  return config.pr.title
}

export const betaRequestOf = (workspace: Workspace) =>
  Effect.gen(function*() {
    yield* channelAt(workspace, BETA_BRANCH)
    return {
      base: releaseRefsOf(workspace.config, 'stable').base,
      remote: RemoteName.make('origin'),
      changesetDir: workspace.config.changesetDir,
      surfaces: workspace.config.versioning.surfaces,
    } satisfies BetaRequest
  })

export const pullRequestRequestOf = (workspace: Workspace, flags: PullRequestFlags) =>
  Effect.gen(function*() {
    const channel: Channel = yield* channelAt(workspace, flags.runningBranch)
    const refs = releaseRefsOf(workspace.config, channel)
    const path = yield* Path.Path
    const cwd = yield* Effect.sync(() => process.cwd())
    const bodyFile = Option.map(
      Option.fromNullishOr(flags.bodyFile),
      (file) => path.relative(cwd, path.resolve(cwd, file)),
    )
    const body = Option.match(Option.fromNullishOr(flags.body), {
      onNone: (): string | undefined =>
        Option.match(bodyFile, {
          onNone: () => workspace.config.pr.body,
          onSome: (): string | undefined => undefined,
        }),
      onSome: (given) => given,
    })
    return yield* decodeFlags(
      S.decodeUnknownEffect(PullRequestRequest)({
        title: pullRequestTitleOf(workspace.config, channel, flags.title),
        body,
        bodyFile: Option.getOrUndefined(bodyFile),
        base: flags.base ?? refs.base,
        branch: flags.branch ?? refs.branch,
        remote: undefined,
        labels: ['release'],
        changelogDir: workspace.config.changelogDir,
        rootChangelog: rootChangelogOf(workspace.config.versioning),
        pnpmLedger: pnpmLedgerOf(workspace.config),
      }),
    )
  })
