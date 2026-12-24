import { NodeHttpServer, NodeServices } from '@effect/platform-node'
import { Cell } from '@systemfsoftware/effect-cell-types'
import { Gherkin, Given, it, layer, makeFeature, Then, When } from '@systemfsoftware/effect-gherkin-spec'
import { GitLive } from '@systemfsoftware/git-adapter'
import { githubReleaseCell } from '@systemfsoftware/github-release-engine'
import { CycleStoreLive, WorkspaceStoreLive } from '@systemfsoftware/workspace-adapter'
import { Effect, Layer, Result } from 'effect'
import { expect, vi } from 'vitest'
import { committedRepo, type Files, insideRepo } from './__fixtures__/RealRepo.js'
import { type Release, standInGitHub } from './__fixtures__/StandInGitHub.js'

const Feature = makeFeature({ it, layer })

const SPAWNS_REAL_GIT_TIMEOUT_MS = 30_000
vi.setConfig({ testTimeout: SPAWNS_REAL_GIT_TIMEOUT_MS })

const ALPHA = '@e2e/alpha@v1.0.0'
const BETA = '@e2e/beta@v2.0.0'
const filesWith = (changelogs: Files): Files => [
  ['package.json', `{\n  "name": "@e2e/root",\n  "private": true,\n  "version": "0.0.0"\n}\n`],
  ['pnpm-workspace.yaml', 'packages:\n  - packages/*\n'],
  ['packages/alpha/package.json', `{\n  "name": "@e2e/alpha",\n  "version": "1.0.0"\n}\n`],
  ['packages/beta/package.json', `{\n  "name": "@e2e/beta",\n  "version": "2.0.0"\n}\n`],
  ...changelogs,
]

const noted = filesWith([
  [
    'packages/alpha/CHANGELOG.md',
    '\r\n<!-- generated -->\r\n# alpha\r\n\r\nAll notable changes.\r\n\r\n## 1.0.0\r\n\r\n- alpha notes\r\n\r\n## 0.9.0\r\n\r\n- old\r\n',
  ],
  ['packages/beta/CHANGELOG.md', 'beta\n====\n\n## 2.0.0\n\n- beta notes\n'],
])

const unlogged = filesWith([])

const sectionless = filesWith([
  ['packages/alpha/CHANGELOG.md', '# alpha\n\n## 0.9.0\n\n- old\n'],
  ['packages/beta/CHANGELOG.md', '# beta\n\n## 2.0.0\n\n- new\n'],
])

const published: ReadonlyArray<Release> = [
  { id: 1, tag: ALPHA, body: 'earlier', latest: false },
  { id: 2, tag: BETA, body: 'earlier', latest: false },
]

const createReleases = (
  files: Files,
  step: { readonly assert?: boolean; readonly dryRun?: boolean },
  seeded: ReadonlyArray<Release> = [],
) =>
  Effect.scoped(Effect.gen(function*() {
    const repo = yield* committedRepo(files)
    const standIn = yield* standInGitHub({ releases: seeded })
    const adapters = Layer.mergeAll(
      WorkspaceStoreLive(repo.root),
      GitLive,
      CycleStoreLive,
      standIn.forge,
    ).pipe(Layer.provide(NodeServices.layer))
    const outcome = yield* insideRepo(
      repo.root,
      Effect.result(Cell.run(Cell.provide(githubReleaseCell, adapters), {
        assert: false,
        dryRun: false,
        ...step,
      })),
    )
    return { outcome, releases: standIn.releases }
  })).pipe(Effect.provide(NodeHttpServer.layerTest))

Feature('The GitHub release step publishes the owed cycle').body(({ scenario }) => {
  scenario(
    'Each owed tag gets a release with its changelog section and the first is promoted',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('a CRLF changelog with a preamble and an earlier version, and one with a setext title')(
        'files',
        () => Effect.succeed(noted),
      ),
      When('the releases are created')('run', (s) => createReleases(s.files, {})),
      Then('GitHub holds both releases and only the first is latest')((s) => {
        expect(Result.getOrThrow(s.run.outcome)).toMatchObject({ _tag: 'GithubReleaseCreated', skipped: 0 })
        expect(s.run.releases).toEqual([
          { id: 1, tag: ALPHA, body: '## 1.0.0\n\n- alpha notes', latest: true },
          { id: 2, tag: BETA, body: '## 2.0.0\n\n- beta notes', latest: false },
        ])
      }),
    ),
  )

  scenario(
    'A tag GitHub already has a release for is left as it is',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('two untagged packages whose releases exist')('files', () => Effect.succeed(noted)),
      When('the releases are created')('run', (s) => createReleases(s.files, {}, published)),
      Then('the step reports them skipped and GitHub is unchanged')((s) => {
        expect(Result.getOrThrow(s.run.outcome)).toMatchObject({ _tag: 'GithubReleaseSkipped', tags: [ALPHA, BETA] })
        expect(s.run.releases).toEqual(published)
      }),
    ),
  )

  scenario(
    'Assert mode counts the changelogs and creates no release',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('two untagged packages with changelogs')('files', () => Effect.succeed(noted)),
      When('the releases are asserted')('run', (s) => createReleases(s.files, { assert: true })),
      Then('both changelogs are counted and GitHub has no release')((s) => {
        expect(Result.getOrThrow(s.run.outcome)).toMatchObject({ _tag: 'GithubReleaseAsserted', count: 2 })
        expect(s.run.releases).toEqual([])
      }),
    ),
  )

  scenario(
    'A dry run names the owed tags and creates no release',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('two untagged packages with changelogs')('files', () => Effect.succeed(noted)),
      When('the releases are previewed')('run', (s) => createReleases(s.files, { dryRun: true })),
      Then('both tags are named and GitHub has no release')((s) => {
        expect(Result.getOrThrow(s.run.outcome)).toMatchObject({ _tag: 'GithubReleasePreview', tags: [ALPHA, BETA] })
        expect(s.run.releases).toEqual([])
      }),
    ),
  )

  scenario(
    'A missing changelog file refuses, naming the package',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('two untagged packages with no changelog')('files', () => Effect.succeed(unlogged)),
      When('the releases are created')('run', (s) => createReleases(s.files, {})),
      Then('it refuses and GitHub has no release')((s) => {
        expect(Result.merge(s.run.outcome)).toMatchObject({ _tag: 'ReleaseChangelogMissing', package: '@e2e/alpha' })
        expect(s.run.releases).toEqual([])
      }),
    ),
  )

  scenario(
    'A changelog without the version section refuses the release',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('alpha whose CHANGELOG.md has no section for its version')('files', () => Effect.succeed(sectionless)),
      When('the releases are created')('run', (s) => createReleases(s.files, {})),
      Then('it names the package, version and changelog, and GitHub has no release')((s) => {
        expect(Result.merge(s.run.outcome)).toMatchObject({
          _tag: 'ReleaseChangelogMissing',
          package: '@e2e/alpha',
          version: '1.0.0',
          changelog: 'packages/alpha/CHANGELOG.md',
        })
        expect(s.run.releases).toEqual([])
      }),
    ),
  )
})
