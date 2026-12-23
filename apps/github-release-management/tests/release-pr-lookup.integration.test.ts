import { NodeHttpServer, NodeServices } from '@effect/platform-node'
import { Cell } from '@systemfsoftware/effect-cell-types'
import { Gherkin, Given, it, layer, makeFeature, Then, When } from '@systemfsoftware/effect-gherkin-spec'
import { GitLive } from '@systemfsoftware/git-adapter'
import { pullRequestCell } from '@systemfsoftware/github-release-engine'
import { GitRef, PrTitle, RelativePath, ReleaseLabel } from '@systemfsoftware/release-language'
import { ChangesetStoreLive, WorkspaceStoreLive } from '@systemfsoftware/workspace-adapter'
import { Effect, Layer } from 'effect'
import { FileSystem } from 'effect/FileSystem'
import { expect, vi } from 'vitest'
import { committedRepo, insideRepo, writeFiles } from './__fixtures__/RealRepo.js'
import { type HeadFilter, OWNER, type Pull, REPO, standInGitHub } from './__fixtures__/StandInGitHub.js'

const Feature = makeFeature({ it, layer })

const SPAWNS_REAL_PNPM_AND_GIT_TIMEOUT_MS = 30_000
vi.setConfig({ testTimeout: SPAWNS_REAL_PNPM_AND_GIT_TIMEOUT_MS })

const SLUG_URL = `https://github.com/${OWNER}/${REPO}.git`
const RELEASE_BRANCH = 'changeset-release/main'
const RELEASE_TITLE = 'chore(release): version packages'
const RELEASE_BODY = 'Consumes the pending intents.'

const dependabotPull = (): Pull => ({
  number: 128,
  head: 'dependabot/npm_and_yarn/effect-4.0.0',
  owner: OWNER,
  title: 'build(deps): bump effect to 4.0.0',
  body: 'Bumps effect from 3.x to 4.0.0.',
  state: 'open',
  labels: [],
})

const releasePull = (): Pull => ({
  number: 7,
  head: RELEASE_BRANCH,
  owner: OWNER,
  title: 'chore(release): old title',
  body: 'old body',
  state: 'open',
  labels: [],
})

const FILES: ReadonlyArray<readonly [string, string]> = [
  ['package.json', `{\n  "name": "@e2e/root",\n  "private": true,\n  "version": "0.0.0"\n}\n`],
  ['pnpm-workspace.yaml', 'packages:\n  - packages/*\n'],
  ['packages/alpha/package.json', `{\n  "name": "@e2e/alpha",\n  "version": "1.0.0"\n}\n`],
  ['.changeset/README.md', '# Changesets\n'],
  ['.changeset/changelogs/.gitkeep', ''],
]

const bumpedRepo = Effect.tap(
  committedRepo(FILES, SLUG_URL),
  (repo) =>
    writeFiles(repo.root, [
      ['packages/alpha/package.json', `{\n  "name": "@e2e/alpha",\n  "version": "1.1.0"\n}\n`],
    ]),
)

const openReleasePullRequest = (seed: ReadonlyArray<Pull>, filter: HeadFilter) =>
  Effect.scoped(Effect.gen(function*() {
    const repo = yield* bumpedRepo
    const emulator = yield* standInGitHub({ pulls: seed, headFilter: filter })
    const adapters = Layer.mergeAll(
      WorkspaceStoreLive(repo.root),
      ChangesetStoreLive({ root: repo.root, changesetDir: RelativePath.make('.changeset') }),
      GitLive,
      emulator.forge,
    ).pipe(Layer.provide(NodeServices.layer))
    const decision = yield* insideRepo(
      repo.root,
      Cell.run(Cell.provide(pullRequestCell, adapters), {
        title: PrTitle.make(RELEASE_TITLE),
        body: RELEASE_BODY,
        base: GitRef.make('main'),
        branch: GitRef.make(RELEASE_BRANCH),
        labels: [ReleaseLabel.make('release')],
        changelogDir: RelativePath.make('.changeset/changelogs'),
      }),
    )
    const fs = yield* FileSystem
    yield* Effect.orDie(fs.remove(repo.scratch, { recursive: true }))
    return { decision, pulls: emulator.pulls, listedHeads: emulator.listedHeads }
  })).pipe(Effect.provide(NodeHttpServer.layerTest))

const untouchedDependabot = (pulls: ReadonlyArray<Pull>): void => {
  expect(pulls.find((pull) => pull.number === 128)).toEqual(dependabotPull())
}

Feature('The release PR lookup only ever finds the release branch PR').body(({ scenario }) => {
  scenario(
    'Another open PR is listed first and GitHub ignores a bare head filter',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('an open Dependabot PR and no release PR, on a host with GitHub head filtering')(
        'seed',
        () => Effect.succeed([dependabotPull()]),
      ),
      When('pr runs on the bumped tree')('run', (s) => openReleasePullRequest(s.seed, 'github-owner-qualified-only')),
      Then('a new release PR is opened and the Dependabot PR keeps its title and body')((s) =>
        Effect.sync(() => {
          expect(s.run.decision).toMatchObject({ _tag: 'PullRequestCreated', number: 129 })
          untouchedDependabot(s.run.pulls)
          expect(s.run.pulls.find((pull) => pull.number === 129)).toMatchObject({
            head: RELEASE_BRANCH,
            title: RELEASE_TITLE,
            body: RELEASE_BODY,
            state: 'open',
          })
          expect(s.run.listedHeads).toEqual([`${OWNER}:${RELEASE_BRANCH}`])
        })
      ),
    ),
  )

  scenario(
    'A host that ignores the head filter altogether still yields no foreign PR',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('an open Dependabot PR and no release PR, on a host that returns every open PR')(
        'seed',
        () => Effect.succeed([dependabotPull()]),
      ),
      When('pr runs on the bumped tree')('run', (s) => openReleasePullRequest(s.seed, 'ignored')),
      Then('a new release PR is opened and the Dependabot PR keeps its title and body')((s) =>
        Effect.sync(() => {
          expect(s.run.decision).toMatchObject({ _tag: 'PullRequestCreated', number: 129 })
          untouchedDependabot(s.run.pulls)
        })
      ),
    ),
  )

  scenario(
    'The release PR listed after another PR is the one updated',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('an open Dependabot PR listed before the open release PR, on a host that returns every open PR')(
        'seed',
        () => Effect.succeed([dependabotPull(), releasePull()]),
      ),
      When('pr runs on the bumped tree')('run', (s) => openReleasePullRequest(s.seed, 'ignored')),
      Then('the release PR gets the release title and body and the Dependabot PR is untouched')((s) =>
        Effect.sync(() => {
          expect(s.run.decision).toMatchObject({ _tag: 'PullRequestUpdated', number: 7 })
          untouchedDependabot(s.run.pulls)
          expect(s.run.pulls.find((pull) => pull.number === 7)).toMatchObject({
            title: RELEASE_TITLE,
            body: RELEASE_BODY,
          })
          expect(s.run.pulls).toHaveLength(2)
        })
      ),
    ),
  )
})
