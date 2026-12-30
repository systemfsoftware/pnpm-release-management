import { NodeServices } from '@effect/platform-node'
import { Cell } from '@systemfsoftware/effect-cell-types'
import { Gherkin, Given, it, layer, makeFeature, Then, When } from '@systemfsoftware/effect-gherkin-spec'
import { GitLive } from '@systemfsoftware/git-adapter'
import { planCell } from '@systemfsoftware/github-release-engine'
import { FsPath, RelativePath } from '@systemfsoftware/release-language'
import { ChangesetStoreLive, CycleStoreLive, WorkspaceStoreLive } from '@systemfsoftware/workspace-adapter'
import { Effect, Layer, Result } from 'effect'
import { FileSystem } from 'effect/FileSystem'
import { Path } from 'effect/Path'
import { expect, vi } from 'vitest'
import { insideRepo, writeFiles } from './__fixtures__/RealGit.js'
import { releasedRepo, type Repo, runTag } from './__fixtures__/ReleasedRepo.js'

const Feature = makeFeature({ it, layer })

const SPAWNS_REAL_PNPM_AND_GIT_TIMEOUT_MS = 30_000
vi.setConfig({ testTimeout: SPAWNS_REAL_PNPM_AND_GIT_TIMEOUT_MS })

const taggedRepo = Effect.tap(releasedRepo, (repo) => runTag(repo, {}))

const writeLateChangeset = (repo: Repo) =>
  writeFiles(repo.root, [['.changeset/late.md', `---\n'@e2e/alpha': patch\n---\n\nA late change.\n`]])

// A changeset that lands after a release commit, before that release is tagged.
const withLateChangeset = Effect.tap(releasedRepo, writeLateChangeset)

const planRelease = (repo: Repo, step: { readonly deferred?: FsPath }) =>
  Effect.gen(function*() {
    const live = Layer.mergeAll(
      ChangesetStoreLive({ root: repo.root, changesetDir: RelativePath.make('.changeset') }),
      WorkspaceStoreLive(repo.root),
      GitLive,
      CycleStoreLive,
    ).pipe(Layer.provide(NodeServices.layer))
    return yield* insideRepo(
      repo.root,
      Effect.result(Cell.run(Cell.provide(planCell, live), step)),
    )
  })

const besideTheCapture = (repo: Repo, name: string) =>
  Effect.map(Path, (path) => FsPath.make(path.join(path.dirname(repo.captured), name)))

Feature('The plan step reads the release state from the repository, owed releases first').body(({ scenario }) => {
  scenario(
    'A pending intent on a released workspace releases nothing',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('both packages tagged and one changeset written since')(
        'repo',
        () => Effect.tap(taggedRepo, writeLateChangeset),
      ),
      When('the release is planned')('outcome', (s) => planRelease(s.repo, {})),
      Then('the phase is none, counting one intent and nothing owed')((s) => {
        expect(Result.getOrThrow(s.outcome)).toMatchObject({ phase: 'none', pendingIntents: 1, thisCycle: 0 })
      }),
    ),
  )

  scenario(
    'A tagged workspace with no changeset settles',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('both packages tagged on origin and no changeset')('repo', () => taggedRepo),
      When('the release is planned')('outcome', (s) => planRelease(s.repo, {})),
      Then('the phase is none, with nothing pending or owed')((s) => {
        expect(Result.getOrThrow(s.outcome)).toMatchObject({ phase: 'none', pendingIntents: 0, thisCycle: 0 })
      }),
    ),
  )

  scenario(
    'A deferred name outside the workspace is reported without failing the plan',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('a tagged workspace and a deferred file naming no member')(
        'run',
        () =>
          Effect.gen(function*() {
            const repo = yield* taggedRepo
            const deferred = yield* besideTheCapture(repo, 'deferred.txt')
            const fs = yield* FileSystem
            yield* fs.writeFileString(deferred, 'ghost\n')
            return { repo, deferred }
          }),
      ),
      When('the release is planned')('outcome', (s) => planRelease(s.run.repo, { deferred: s.run.deferred })),
      Then('the plan succeeds and lists the name as unpublished')((s) => {
        expect(Result.getOrThrow(s.outcome)).toMatchObject({ phase: 'none', deferred: 1, unpublished: ['ghost'] })
      }),
    ),
  )

  scenario(
    'A deferred path with no file behind it refuses the plan',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('a tagged workspace and a deferred path that does not exist')(
        'run',
        () =>
          Effect.gen(function*() {
            const repo = yield* taggedRepo
            return { repo, deferred: yield* besideTheCapture(repo, 'nope.txt') }
          }),
      ),
      When('the release is planned')('outcome', (s) => planRelease(s.run.repo, { deferred: s.run.deferred })),
      Then('it refuses, naming the path')((s) => {
        expect(Result.merge(s.outcome)).toMatchObject({ _tag: 'PlanCapturedMalformed', path: s.run.deferred })
      }),
    ),
  )

  scenario(
    'A changeset that lands on an untagged release waits for that release',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('a release commit with no tags and a changeset on top')('repo', () => withLateChangeset),
      When('the release is planned')('outcome', (s) => planRelease(s.repo, {})),
      Then('both untagged packages are owed first')((s) => {
        expect(Result.getOrThrow(s.outcome)).toMatchObject({ phase: 'release', pendingIntents: 1, thisCycle: 2 })
      }),
    ),
  )

  scenario(
    'Deferring the untagged packages leaves nothing to release',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('a release commit with no tags, a changeset on top and both packages deferred')(
        'run',
        () =>
          Effect.gen(function*() {
            const repo = yield* withLateChangeset
            const deferred = yield* besideTheCapture(repo, 'deferred.txt')
            const fs = yield* FileSystem
            yield* fs.writeFileString(deferred, '@e2e/alpha\n@e2e/beta\n')
            return { repo, deferred }
          }),
      ),
      When('the release is planned')('outcome', (s) => planRelease(s.run.repo, { deferred: s.run.deferred })),
      Then('nothing is owed and the pending changeset is counted')((s) => {
        expect(Result.getOrThrow(s.outcome)).toMatchObject({
          phase: 'none',
          thisCycle: 0,
          deferred: 2,
          pendingIntents: 1,
        })
      }),
    ),
  )
})
