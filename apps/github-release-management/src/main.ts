import { NodeRuntime, NodeServices } from '@effect/platform-node'
import { program, ReporterLive } from '@systemfsoftware/cli-adapter'
import { Cell } from '@systemfsoftware/effect-cell-types'
import { BranchLive, GitLive } from '@systemfsoftware/git-adapter'
import { ForgeConfig, ForgeLive } from '@systemfsoftware/github-adapter'
import {
  betaLand,
  betaSync,
  githubReleaseCell,
  planCell,
  pullRequestCell,
  tagCell,
} from '@systemfsoftware/github-release-engine'
import { ProcessLive } from '@systemfsoftware/process-adapter'
import { ReleaseConfigStore, RepoRoot } from '@systemfsoftware/release-language'
import {
  ChangelogStoreLive,
  ChangesetStoreLive,
  CycleStoreLive,
  ReleaseConfigStoreLive,
  SurfaceStoreLive,
  WorkspaceStoreLive,
} from '@systemfsoftware/workspace-adapter'
import { Effect, Layer, Option } from 'effect'
import * as S from 'effect/Schema'
import { Command, Flag } from 'effect/unstable/cli'
import {
  betaRequestOf,
  CHANGESET_FALLBACK,
  planRequestOf,
  pullRequestRequestOf,
  releaseRequestOf,
  tagRequestOf,
  workspaceOf,
} from './boundary.js'
import {
  renderBetaLanded,
  renderBetaRefusal,
  renderBetaSynced,
  renderPlan,
  renderPlanRefusal,
  renderPullRequest,
  renderPullRequestRefusal,
  renderRelease,
  renderReleaseRefusal,
  renderTag,
  renderTagRefusal,
} from './render.js'

const VERSION = '0.0.0'

const workspaceAtEdge = Effect.gen(function*() {
  const cwd = yield* Effect.sync(() => process.cwd())
  const root = yield* S.decodeUnknownEffect(RepoRoot)(cwd).pipe(Effect.orDie)
  const changesetDir = yield* Effect.flatMap(
    ReleaseConfigStore,
    (configs) => configs.loadConfig(root),
  ).pipe(
    Effect.map((config) => config.changesetDir),
    Effect.orElseSucceed(() => CHANGESET_FALLBACK),
  )
  return { root, changesetDir }
})

const MainLive = Layer.unwrap(
  Effect.map(
    workspaceAtEdge.pipe(
      Effect.provide(ReleaseConfigStoreLive),
      Effect.provide(NodeServices.layer),
    ),
    ({ root, changesetDir }) =>
      Layer.mergeAll(
        Layer.provide(
          ForgeLive,
          Layer.succeed(ForgeConfig, {
            token: process.env['GITHUB_TOKEN'],
            baseUrl: process.env['GITHUB_API_URL'],
          }),
        ),
        GitLive,
        BranchLive,
        ProcessLive,
        ChangelogStoreLive(root),
        ChangesetStoreLive({ root, changesetDir }),
        CycleStoreLive,
        ReleaseConfigStoreLive,
        SurfaceStoreLive(root),
        WorkspaceStoreLive(root),
      ).pipe(Layer.provide(NodeServices.layer)),
  ),
)

const plan = Command.make('plan', {
  deferred: Flag.string('deferred').pipe(Flag.optional),
  output: Flag.string('output').pipe(Flag.optional),
  remote: Flag.string('remote').pipe(Flag.optional),
  config: Flag.string('config').pipe(Flag.optional),
  runningBranch: Flag.string('running-branch').pipe(Flag.optional),
}, (flags) =>
  Effect.gen(function*() {
    const workspace = yield* workspaceOf(flags.config)
    const request = yield* planRequestOf(workspace, {
      deferred: Option.getOrUndefined(flags.deferred),
      remote: Option.getOrUndefined(flags.remote),
      runningBranch: Option.getOrUndefined(flags.runningBranch),
    })
    const report = yield* Cell.run(planCell, request)
    yield* renderPlan(report, Option.getOrUndefined(flags.output))
  }).pipe(Effect.catch(renderPlanRefusal)))

const tag = Command.make('tag', {
  dryRun: Flag.boolean('dry-run').pipe(Flag.withDefault(false)),
  json: Flag.boolean('json').pipe(Flag.withDefault(false)),
  captured: Flag.string('captured').pipe(Flag.optional),
  capturedFile: Flag.string('captured-file').pipe(Flag.optional),
  exclude: Flag.string('exclude').pipe(Flag.optional),
  output: Flag.string('output').pipe(Flag.optional),
  remote: Flag.string('remote').pipe(Flag.optional),
  config: Flag.string('config').pipe(Flag.optional),
}, (flags) =>
  Effect.gen(function*() {
    const workspace = yield* workspaceOf(flags.config)
    const output = Option.getOrUndefined(flags.output)
    const request = yield* tagRequestOf(workspace, {
      captured: Option.getOrUndefined(flags.captured),
      capturedFile: Option.getOrUndefined(flags.capturedFile),
      exclude: Option.getOrUndefined(flags.exclude),
      output,
      remote: Option.getOrUndefined(flags.remote),
      dryRun: flags.dryRun,
      json: flags.json,
    })
    const decision = yield* Cell.run(tagCell, request)
    yield* renderTag(decision, { output, json: flags.json, dryRun: flags.dryRun })
  }).pipe(Effect.catch(renderTagRefusal)))

const releaseCommand = Command.make('release', {
  dryRun: Flag.boolean('dry-run').pipe(Flag.withDefault(false)),
  assert: Flag.boolean('assert').pipe(Flag.withDefault(false)),
  captured: Flag.string('captured').pipe(Flag.optional),
  capturedFile: Flag.string('captured-file').pipe(Flag.optional),
  config: Flag.string('config').pipe(Flag.optional),
}, (flags) =>
  Effect.gen(function*() {
    const workspace = yield* workspaceOf(flags.config)
    const request = yield* releaseRequestOf(workspace, {
      captured: Option.getOrUndefined(flags.captured),
      capturedFile: Option.getOrUndefined(flags.capturedFile),
      assert: flags.assert,
      dryRun: flags.dryRun,
    })
    const decision = yield* Cell.run(githubReleaseCell, request)
    yield* renderRelease(decision)
  }).pipe(Effect.catch(renderReleaseRefusal)))

const pr = Command.make('pr', {
  title: Flag.string('title').pipe(Flag.optional),
  body: Flag.string('body').pipe(Flag.optional),
  bodyFile: Flag.string('body-file').pipe(Flag.optional),
  base: Flag.string('base').pipe(Flag.optional),
  branch: Flag.string('branch').pipe(Flag.optional),
  config: Flag.string('config').pipe(Flag.optional),
  output: Flag.string('output').pipe(Flag.optional),
  runningBranch: Flag.string('running-branch').pipe(Flag.optional),
}, (flags) =>
  Effect.gen(function*() {
    const workspace = yield* workspaceOf(flags.config)
    const request = yield* pullRequestRequestOf(workspace, {
      runningBranch: Option.getOrUndefined(flags.runningBranch),
      title: Option.getOrUndefined(flags.title),
      body: Option.getOrUndefined(flags.body),
      bodyFile: Option.getOrUndefined(flags.bodyFile),
      base: Option.getOrUndefined(flags.base),
      branch: Option.getOrUndefined(flags.branch),
    })
    const decision = yield* Cell.run(pullRequestCell, request)
    yield* renderPullRequest(decision, { branch: request.branch, output: Option.getOrUndefined(flags.output) })
  }).pipe(Effect.catch(renderPullRequestRefusal)))

const sync = Command.make(
  'sync',
  { config: Flag.string('config').pipe(Flag.optional) },
  (flags) =>
    Effect.gen(function*() {
      const request = yield* betaRequestOf(yield* workspaceOf(flags.config))
      yield* renderBetaSynced(yield* betaSync(request))
    }).pipe(Effect.catch(renderBetaRefusal)),
)

const land = Command.make(
  'land',
  { config: Flag.string('config').pipe(Flag.optional) },
  (flags) =>
    Effect.gen(function*() {
      const request = yield* betaRequestOf(yield* workspaceOf(flags.config))
      yield* renderBetaLanded(yield* betaLand(request))
    }).pipe(Effect.catch(renderBetaRefusal)),
)

const beta = Command.make('beta').pipe(
  Command.withDescription('Move changes between the base branch and the beta branch'),
  Command.withSubcommands([sync, land]),
)

const release = Command.make('release').pipe(
  Command.withDescription('Plan release phases, open release PRs, tag and publish GitHub releases'),
  Command.withSubcommands([plan, pr, tag, releaseCommand, beta]),
)

NodeRuntime.runMain(
  Effect.provide(
    program(release, VERSION),
    Layer.mergeAll(MainLive, ReporterLive, NodeServices.layer),
  ),
)
