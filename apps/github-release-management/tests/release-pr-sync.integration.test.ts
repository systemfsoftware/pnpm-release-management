import { NodeHttpServer, NodeServices } from '@effect/platform-node'
import { Cell } from '@systemfsoftware/effect-cell-types'
import { Gherkin, Given, it, layer, makeFeature, Then, When } from '@systemfsoftware/effect-gherkin-spec'
import { GitLive } from '@systemfsoftware/git-adapter'
import { pullRequestCell } from '@systemfsoftware/github-release-engine'
import { GitRef, PrTitle, RelativePath, ReleaseLabel } from '@systemfsoftware/release-language'
import { ChangesetStoreLive, WorkspaceStoreLive } from '@systemfsoftware/workspace-adapter'
import { Effect, Layer, Result } from 'effect'
import { expect, vi } from 'vitest'
import { committedRepo, type Files, git, insideRepo, writeFiles } from './__fixtures__/RealRepo.js'
import { OWNER, type Pull, type Seed, standInGitHub } from './__fixtures__/StandInGitHub.js'

const Feature = makeFeature({ it, layer })

const SPAWNS_REAL_GIT_TIMEOUT_MS = 30_000
vi.setConfig({ testTimeout: SPAWNS_REAL_GIT_TIMEOUT_MS })

const RELEASE_BRANCH = 'changeset-release/main'
const RELEASE_TITLE = 'chore(release): version packages'

const FILES: Files = [
  ['package.json', `{\n  "name": "@e2e/root",\n  "private": true,\n  "version": "0.0.0"\n}\n`],
  ['pnpm-workspace.yaml', 'packages:\n  - packages/*\n'],
  ['packages/alpha/package.json', `{\n  "name": "@e2e/alpha",\n  "version": "1.0.0"\n}\n`],
  ['.changeset/README.md', '# Changesets\n'],
  ['.changeset/changelogs/.gitkeep', ''],
]

const openRelease: Pull = {
  number: 12,
  head: RELEASE_BRANCH,
  owner: OWNER,
  title: 'chore(release): old title',
  body: 'old body',
  state: 'open',
  labels: [],
}

const cleanRepo = committedRepo(FILES)

const bumpedRepo = Effect.tap(cleanRepo, (repo) =>
  writeFiles(repo.root, [
    ['packages/alpha/package.json', `{\n  "name": "@e2e/alpha",\n  "version": "1.1.0"\n}\n`],
  ]))

const openedBranchRepo = Effect.tap(
  cleanRepo,
  (repo) => git(repo.root, 'push', '-q', 'origin', `main:${RELEASE_BRANCH}`),
)

type Repo = Effect.Success<typeof cleanRepo>

const syncReleasePull = (repo: Repo, seed: Seed, step: { readonly bodyFile?: RelativePath }) =>
  Effect.scoped(Effect.gen(function*() {
    const standIn = yield* standInGitHub(seed)
    const adapters = Layer.mergeAll(
      WorkspaceStoreLive(repo.root),
      ChangesetStoreLive({ root: repo.root, changesetDir: RelativePath.make('.changeset') }),
      GitLive,
      standIn.forge,
    ).pipe(Layer.provide(NodeServices.layer))
    const outcome = yield* insideRepo(
      repo.root,
      Effect.result(Cell.run(Cell.provide(pullRequestCell, adapters), {
        title: PrTitle.make(RELEASE_TITLE),
        base: GitRef.make('main'),
        branch: GitRef.make(RELEASE_BRANCH),
        labels: [ReleaseLabel.make('release')],
        changelogDir: RelativePath.make('.changeset/changelogs'),
        ...step,
      })),
    )
    const branches = yield* git(repo.remote, 'for-each-ref', 'refs/heads', '--format=%(refname:short) %(subject)')
    return { outcome, pulls: standIn.pulls, branches }
  })).pipe(Effect.provide(NodeHttpServer.layerTest))

Feature('The release PR follows the tree the version step left').body(({ scenario }) => {
  scenario(
    'A bumped tree with no release PR opens one, labelled, on a pushed release branch',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('a bumped tree and no open release PR')('repo', () => bumpedRepo),
      When('pr runs')('run', (s) => syncReleasePull(s.repo, {}, {})),
      Then('GitHub holds one labelled PR and origin holds the release commit')((s) => {
        expect(Result.getOrThrow(s.run.outcome)).toMatchObject({ _tag: 'PullRequestCreated', number: 1 })
        expect(s.run.pulls).toMatchObject([{ head: RELEASE_BRANCH, title: RELEASE_TITLE, labels: ['release'] }])
        expect(s.run.branches).toEqual(`${RELEASE_BRANCH} ${RELEASE_TITLE}`)
      }),
    ),
  )

  scenario(
    'A bumped tree with an open release PR refreshes it and labels it',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('a bumped tree and an open release PR with an old title')('repo', () => bumpedRepo),
      When('pr runs')('run', (s) => syncReleasePull(s.repo, { pulls: [openRelease] }, {})),
      Then('the same PR carries the release title and label')((s) => {
        expect(Result.getOrThrow(s.run.outcome)).toMatchObject({ _tag: 'PullRequestUpdated', number: 12 })
        expect(s.run.pulls).toMatchObject([{ number: 12, title: RELEASE_TITLE, labels: ['release'] }])
      }),
    ),
  )

  scenario(
    'An unchanged tree closes the open release PR and deletes its branch',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('an unchanged tree, an open release PR and its branch on origin')('repo', () => openedBranchRepo),
      When('pr runs')('run', (s) => syncReleasePull(s.repo, { pulls: [openRelease] }, {})),
      Then('the PR is closed and origin no longer has the branch')((s) => {
        expect(Result.getOrThrow(s.run.outcome)).toMatchObject({
          _tag: 'PullRequestClosed',
          number: 12,
          branch: { deleted: true },
        })
        expect(s.run.pulls).toMatchObject([{ number: 12, state: 'closed' }])
        expect(s.run.branches).toEqual('')
      }),
    ),
  )

  scenario(
    'A body file that cannot be read refuses before anything is pushed',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('a bumped tree and a body file that does not exist')('repo', () => bumpedRepo),
      When('pr runs')(
        'run',
        (s) => syncReleasePull(s.repo, {}, { bodyFile: RelativePath.make('notes/missing.md') }),
      ),
      Then('it refuses, naming the file, with no PR and no branch')((s) => {
        expect(Result.merge(s.run.outcome)).toMatchObject({
          _tag: 'PullRequestBodyUnreadable',
          path: 'notes/missing.md',
        })
        expect(s.run.pulls).toEqual([])
        expect(s.run.branches).toEqual('')
      }),
    ),
  )
})
