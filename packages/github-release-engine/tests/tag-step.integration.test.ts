import { NodeServices } from '@effect/platform-node'
import { Gherkin, Given, it, layer, makeFeature, Then, When } from '@systemfsoftware/effect-gherkin-spec'
import { Effect, Result } from 'effect'
import { FileSystem } from 'effect/FileSystem'
import * as S from 'effect/Schema'
import { expect, vi } from 'vitest'
import { CapturedFile } from './__fixtures__/CapturedFile.schema.js'
import { git } from './__fixtures__/RealGit.js'
import {
  ALPHA,
  BETA,
  releasedRepo,
  releasedRepoWith,
  type Repo,
  REPOSITORY_STORAGE,
  runTag,
} from './__fixtures__/ReleasedRepo.js'

const Feature = makeFeature({ it, layer })

const SPAWNS_REAL_PNPM_AND_GIT_TIMEOUT_MS = 30_000
vi.setConfig({ testTimeout: SPAWNS_REAL_PNPM_AND_GIT_TIMEOUT_MS })

const originTags = (repo: Repo) => git(repo.remote, 'for-each-ref', 'refs/tags', '--format=%(refname:short)')

const readCaptured = (repo: Repo) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem
    return yield* S.decodeUnknownEffect(CapturedFile)(yield* fs.readFileString(repo.captured))
  })

const taggedRepo = Effect.tap(releasedRepo, (repo) => runTag(repo, {}))

const capturedAndTaggedRepo = Effect.tap(
  releasedRepo,
  (repo) => Effect.andThen(runTag(repo, { output: repo.captured }), runTag(repo, { captured: repo.captured })),
)

Feature('The tag step writes only the tags that are owed').body(({ scenario }) => {
  scenario(
    'A dry run names both owed tags and creates none',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('a release commit with two untagged packages')('repo', () => releasedRepo),
      When('tag runs dry')('outcome', (s) => runTag(s.repo, { dryRun: true })),
      Then('the preview names both tags and neither the clone nor origin has a tag')((s) =>
        Effect.gen(function*() {
          expect(Result.getOrThrow(s.outcome)).toMatchObject({ _tag: 'TagPreview', tags: [ALPHA, BETA] })
          expect(yield* git(s.repo.root, 'tag', '--list')).toEqual('')
          expect(yield* originTags(s.repo)).toEqual('')
        })
      ),
    ),
  )

  scenario(
    'A workspace whose tags are all on origin is up to date',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('a release commit an earlier run already tagged')('repo', () => taggedRepo),
      When('tag runs again')('outcome', (s) => runTag(s.repo, {})),
      Then('it reports up to date and origin keeps the two tags')((s) =>
        Effect.gen(function*() {
          expect(Result.getOrThrow(s.outcome)).toMatchObject({ _tag: 'TagUpToDate' })
          expect(yield* originTags(s.repo)).toEqual(`${ALPHA}\n${BETA}`)
        })
      ),
    ),
  )

  scenario(
    'A captured cycle whose tags are all pushed succeeds and pushes nothing',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('a captured cycle already tagged on origin')('repo', () => capturedAndTaggedRepo),
      When('tag runs on the captured file again')('outcome', (s) => runTag(s.repo, { captured: s.repo.captured })),
      Then('it succeeds, and origin gains neither a branch nor a tag')((s) =>
        Effect.gen(function*() {
          expect(Result.getOrThrow(s.outcome)).toMatchObject({ _tag: 'TagPushed', tags: [ALPHA, BETA] })
          expect(yield* git(s.repo.remote, 'for-each-ref', '--format=%(refname:short)')).toEqual(`${ALPHA}\n${BETA}`)
        })
      ),
    ),
  )

  scenario(
    'A malformed captured file refuses tagging',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('a release commit and a captured file holding other text')(
        'repo',
        () =>
          Effect.tap(releasedRepo, (repo) =>
            Effect.gen(function*() {
              const fs = yield* FileSystem
              yield* fs.writeFileString(repo.captured, 'nope')
            })),
      ),
      When('tag runs on it')('outcome', (s) => runTag(s.repo, { captured: s.repo.captured })),
      Then('it refuses, naming the file, and origin has no tag')((s) =>
        Effect.gen(function*() {
          expect(Result.merge(s.outcome)).toMatchObject({ _tag: 'TagCapturedMalformed', path: s.repo.captured })
          expect(yield* originTags(s.repo)).toEqual('')
        })
      ),
    ),
  )

  scenario(
    'A preview with an output file writes every owed entry to it',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('a release commit with two untagged packages')('repo', () => releasedRepo),
      When('tag writes the cycle to a file')('outcome', (s) => runTag(s.repo, { output: s.repo.captured })),
      Then('the file names each tag with its package, version and parked changelog, and nothing is pushed')((s) =>
        Effect.gen(function*() {
          expect(yield* readCaptured(s.repo)).toMatchObject([
            {
              name: '@e2e/alpha',
              version: '1.0.0',
              tag: ALPHA,
              changelog: '.changeset/changelogs/@e2e!alpha@1.0.0.md',
            },
            { name: '@e2e/beta', version: '2.0.0', tag: BETA, changelog: '.changeset/changelogs/@e2e!beta@2.0.0.md' },
          ])
          expect(yield* originTags(s.repo)).toEqual('')
        })
      ),
    ),
  )

  scenario(
    'Under repository storage the captured cycle points at each package changelog',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('a release commit whose workspace keeps changelogs in the repository')(
        'repo',
        () => releasedRepoWith(REPOSITORY_STORAGE),
      ),
      When('tag writes the cycle to a file')('outcome', (s) => runTag(s.repo, { output: s.repo.captured })),
      Then('each entry names the package CHANGELOG.md, not a parked file')((s) =>
        Effect.gen(function*() {
          expect((yield* readCaptured(s.repo)).map((entry) => entry['changelog'])).toEqual([
            'packages/alpha/CHANGELOG.md',
            'packages/beta/CHANGELOG.md',
          ])
        })
      ),
    ),
  )
})
