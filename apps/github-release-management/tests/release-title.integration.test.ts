import { NodeHttpServer, NodeServices } from '@effect/platform-node'
import { Cell } from '@systemfsoftware/effect-cell-types'
import { Gherkin, Given, it, layer, makeFeature, Then, When } from '@systemfsoftware/effect-gherkin-spec'
import { GitLive } from '@systemfsoftware/git-adapter'
import { pullRequestCell } from '@systemfsoftware/github-release-engine'
import { pullRequestRequestOf } from '@systemfsoftware/github-release-management/boundary'
import { RelativePath, ReleaseConfig } from '@systemfsoftware/release-language'
import { ChangesetStoreLive, WorkspaceStoreLive } from '@systemfsoftware/workspace-adapter'
import { Effect, Layer, Result } from 'effect'
import * as S from 'effect/Schema'
import { expect, vi } from 'vitest'
import { committedRepo, type Files, git, insideRepo, writeFiles } from './__fixtures__/RealRepo.js'
import { OWNER, type Pull, type Seed, standInGitHub } from './__fixtures__/StandInGitHub.js'

const Feature = makeFeature({ it, layer })

const SPAWNS_REAL_GIT_TIMEOUT_MS = 30_000
vi.setConfig({ testTimeout: SPAWNS_REAL_GIT_TIMEOUT_MS })

const RELEASE_BRANCH = 'changeset-release/main'
const BETA_BRANCH = 'changeset-release/beta'
const RELEASE_TITLE = 'chore(release): version packages'

const FILES: Files = [
  ['package.json', `{\n  "name": "@e2e/root",\n  "private": true,\n  "version": "0.0.0"\n}\n`],
  ['pnpm-workspace.yaml', 'packages:\n  - packages/*\n'],
  ['packages/alpha/package.json', `{\n  "name": "@e2e/alpha",\n  "version": "1.0.0"\n}\n`],
  ['.changeset/README.md', '# Changesets\n'],
  ['.changeset/changelogs/.gitkeep', ''],
]

const openBetaRelease: Pull = {
  number: 12,
  head: BETA_BRANCH,
  owner: OWNER,
  title: 'chore(release): old title',
  body: 'old body',
  state: 'open',
  labels: [],
}

const bumpedRepo = Effect.tap(committedRepo(FILES), (repo) =>
  writeFiles(repo.root, [
    ['packages/alpha/package.json', `{\n  "name": "@e2e/alpha",\n  "version": "1.1.0"\n}\n`],
  ]))

type Repo = Effect.Success<typeof bumpedRepo>

const runPullRequest = (
  repo: Repo,
  runningBranch: string,
  options: { readonly title?: string; readonly seed?: Seed } = {},
) =>
  Effect.scoped(Effect.gen(function*() {
    const standIn = yield* standInGitHub(options.seed ?? {})
    const adapters = Layer.mergeAll(
      WorkspaceStoreLive(repo.root),
      ChangesetStoreLive({ root: repo.root, changesetDir: RelativePath.make('.changeset') }),
      GitLive,
      standIn.forge,
    ).pipe(Layer.provide(NodeServices.layer))
    const config = yield* S.decodeUnknownEffect(ReleaseConfig)({
      base: 'main',
      branch: RELEASE_BRANCH,
      versioning: {},
      gate: { strategy: 'paths' },
      pr: { title: RELEASE_TITLE, body: 'Consumes the pending intents.' },
    })
    const request = yield* pullRequestRequestOf({ root: repo.root, config }, {
      title: options.title,
      body: undefined,
      bodyFile: undefined,
      base: undefined,
      branch: undefined,
      runningBranch,
    }).pipe(Effect.provide(NodeServices.layer))
    const outcome = yield* insideRepo(
      repo.root,
      Effect.result(Cell.run(Cell.provide(pullRequestCell, adapters), request)),
    )
    const branches = yield* git(repo.remote, 'for-each-ref', 'refs/heads', '--format=%(refname:short) %(subject)')
    return { outcome, pulls: standIn.pulls, branches }
  })).pipe(Effect.provide(NodeHttpServer.layerTest))

Feature('The beta release title marks the channel').body(({ scenario }) => {
  scenario(
    'A beta release marks its pull request and release commit with the channel',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('a bumped tree and no open beta release pull request')('repo', () => bumpedRepo),
      When('pr runs on beta')('run', (s) => runPullRequest(s.repo, 'beta')),
      Then('the pull request and its commit end with the beta marker')((s) => {
        expect(Result.getOrThrow(s.run.outcome)).toMatchObject({ _tag: 'PullRequestCreated', number: 1 })
        expect(s.run.pulls).toMatchObject([{ head: BETA_BRANCH, title: `${RELEASE_TITLE} (beta)` }])
        expect(s.run.branches).toEqual(`${BETA_BRANCH} ${RELEASE_TITLE} (beta)`)
      }),
    ),
  )

  scenario(
    'An open beta release pull request takes the beta title on its next update',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('a bumped tree and an open beta pull request with an old title')('repo', () => bumpedRepo),
      When('pr runs on beta')(
        'run',
        (s) => runPullRequest(s.repo, 'beta', { seed: { pulls: [openBetaRelease] } }),
      ),
      Then('the same pull request carries the beta title')((s) => {
        expect(Result.getOrThrow(s.run.outcome)).toMatchObject({ _tag: 'PullRequestUpdated', number: 12 })
        expect(s.run.pulls).toMatchObject([{ number: 12, title: `${RELEASE_TITLE} (beta)` }])
      }),
    ),
  )

  scenario(
    'A base branch release keeps the configured title unchanged',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('a bumped tree and no open release pull request')('repo', () => bumpedRepo),
      When('pr runs on the base branch')('run', (s) => runPullRequest(s.repo, 'main')),
      Then('the pull request and its commit carry the configured title')((s) => {
        expect(Result.getOrThrow(s.run.outcome)).toMatchObject({ _tag: 'PullRequestCreated', number: 1 })
        expect(s.run.pulls).toMatchObject([{ head: RELEASE_BRANCH, title: RELEASE_TITLE }])
        expect(s.run.branches).toEqual(`${RELEASE_BRANCH} ${RELEASE_TITLE}`)
      }),
    ),
  )

  scenario(
    'A title given on the command line is used as given on beta',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('a bumped tree and no open beta release pull request')('repo', () => bumpedRepo),
      When('pr runs on beta with a title')(
        'run',
        (s) => runPullRequest(s.repo, 'beta', { title: 'custom release title' }),
      ),
      Then('the pull request and its commit carry the given title')((s) => {
        expect(s.run.pulls).toMatchObject([{ head: BETA_BRANCH, title: 'custom release title' }])
        expect(s.run.branches).toEqual(`${BETA_BRANCH} custom release title`)
      }),
    ),
  )
})
