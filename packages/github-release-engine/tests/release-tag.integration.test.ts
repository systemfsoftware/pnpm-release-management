import { NodeServices } from '@effect/platform-node'
import { Gherkin, Given, it, layer, makeFeature, Then, When } from '@systemfsoftware/effect-gherkin-spec'
import type { TagDecision } from '@systemfsoftware/github-release-engine'
import { Effect, Result } from 'effect'
import { FileSystem } from 'effect/FileSystem'
import * as S from 'effect/Schema'
import { expect, vi } from 'vitest'
import { CapturedFile } from './__fixtures__/CapturedFile.schema.js'
import { git, SEED_IDENTITY } from './__fixtures__/RealGit.js'
import { ALPHA, BETA, releasedRepo, type Repo, runTag } from './__fixtures__/ReleasedRepo.js'

const Feature = makeFeature({ it, layer })

const SPAWNS_REAL_PNPM_AND_GIT_TIMEOUT_MS = 30_000
vi.setConfig({ testTimeout: SPAWNS_REAL_PNPM_AND_GIT_TIMEOUT_MS })

const BOT = 'github-actions[bot] <41898282+github-actions[bot]@users.noreply.github.com>'
const SEED = 'seed <seed@example.invalid>'

const captureCycle = (repo: Repo) =>
  Effect.tap(
    runTag(repo, { output: repo.captured }),
    (captured) => Effect.sync(() => expect(Result.getOrThrow(captured)._tag).toEqual('TagPreview')),
  )

const tagCaptured = (repo: Repo) => runTag(repo, { captured: repo.captured })

const releaseTags = (repo: Repo) => Effect.andThen(captureCycle(repo), tagCaptured(repo))

const readCapturedFile = (repo: Repo) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem
    return yield* S.decodeUnknownEffect(CapturedFile)(yield* fs.readFileString(repo.captured))
  })

const keepOnlyCaptured = (repo: Repo, tag: string) =>
  Effect.gen(function*() {
    const kept = (yield* readCapturedFile(repo)).filter((entry) => entry['tag'] === tag)
    const fs = yield* FileSystem
    yield* fs.writeFileString(repo.captured, `${JSON.stringify(kept)}\n`)
  })

const recaptured = (repo: Repo) =>
  Effect.gen(function*() {
    yield* captureCycle(repo)
    return (yield* readCapturedFile(repo)).map((entry) => entry['tag'])
  })

const pushAlphaAs = (repo: Repo, message: string) =>
  Effect.gen(function*() {
    yield* git(repo.root, ...SEED_IDENTITY, 'tag', '-a', ALPHA, '-m', message)
    yield* git(repo.root, 'push', '-q', 'origin', `refs/tags/${ALPHA}`)
  })

const pushedTags = (repo: Repo) =>
  Effect.map(
    git(
      repo.remote,
      'for-each-ref',
      'refs/tags',
      '--format=%(refname:short)|%(taggername) %(taggeremail)|%(*objectname)',
    ),
    (listing) => listing.split('\n').filter((line) => line.length > 0),
  )

const expectPushed = <E>(outcome: Result.Result<TagDecision, E>, tags: ReadonlyArray<string>) =>
  Result.match(outcome, {
    onSuccess: (decision) => expect(decision).toMatchObject({ _tag: 'TagPushed', tags }),
    onFailure: (refusal) => expect.fail(`expected pushed tags, got ${JSON.stringify(refusal)}`),
  })

Feature('The tag step pushes annotated release tags from the commit it releases').body(({ scenario }) => {
  scenario(
    'With no HOME and no git identity, every tag is pushed with the release bot as tagger',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('a released workspace with two packages and a bare origin')('repo', () => releasedRepo),
      When('tag captures the cycle and then tags it, as release.yml runs it')('outcome', (s) => releaseTags(s.repo)),
      Then('origin holds both tags at the release commit, tagged by github-actions[bot]')((s) =>
        Effect.gen(function*() {
          expectPushed(s.outcome, [ALPHA, BETA])
          const head = yield* git(s.repo.root, 'rev-parse', 'HEAD')
          expect(yield* pushedTags(s.repo)).toEqual([`${ALPHA}|${BOT}|${head}`, `${BETA}|${BOT}|${head}`])
        })
      ),
    ),
  )

  scenario(
    'Re-running the tag job after an earlier run pushed part of the tag set pushes the rest',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('an earlier run that captured both tags and pushed only alpha before failing')(
        'repo',
        () => Effect.tap(releasedRepo, (repo) => Effect.andThen(captureCycle(repo), pushAlphaAs(repo, 'earlier run'))),
      ),
      When('the job re-runs: tag captures the cycle again and tags it')('outcome', (s) => releaseTags(s.repo)),
      Then('the alpha tag is left as the earlier run pushed it and the beta tag is added')((s) =>
        Effect.gen(function*() {
          expectPushed(s.outcome, [BETA])
          const head = yield* git(s.repo.root, 'rev-parse', 'HEAD')
          expect(yield* pushedTags(s.repo)).toEqual([`${ALPHA}|${SEED}|${head}`, `${BETA}|${BOT}|${head}`])
        })
      ),
    ),
  )

  scenario(
    'A caller that narrows the captured cycle tags only what it kept, and the next capture names the rest',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('a captured cycle of both tags, narrowed by the caller to beta alone')(
        'repo',
        () => Effect.tap(releasedRepo, (repo) => Effect.andThen(captureCycle(repo), keepOnlyCaptured(repo, BETA))),
      ),
      When('tag runs on the narrowed file')('outcome', (s) => tagCaptured(s.repo)),
      Then('origin holds only beta, and capturing again names only alpha')((s) =>
        Effect.gen(function*() {
          expectPushed(s.outcome, [BETA])
          const head = yield* git(s.repo.root, 'rev-parse', 'HEAD')
          expect(yield* pushedTags(s.repo)).toEqual([`${BETA}|${BOT}|${head}`])
          expect(yield* recaptured(s.repo)).toEqual([ALPHA])
        })
      ),
    ),
  )

  scenario(
    'A captured cycle naming a tag already pushed at the release commit pushes only the rest',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('a captured cycle of both tags, then alpha pushed at the release commit')(
        'repo',
        () => Effect.tap(releasedRepo, (repo) => Effect.andThen(captureCycle(repo), pushAlphaAs(repo, 'earlier run'))),
      ),
      When('tag runs on that captured file')('outcome', (s) => tagCaptured(s.repo)),
      Then('tag succeeds, leaving alpha as it was and adding beta')((s) =>
        Effect.gen(function*() {
          expectPushed(s.outcome, [ALPHA, BETA])
          const head = yield* git(s.repo.root, 'rev-parse', 'HEAD')
          expect(yield* pushedTags(s.repo)).toEqual([`${ALPHA}|${SEED}|${head}`, `${BETA}|${BOT}|${head}`])
        })
      ),
    ),
  )

  scenario(
    'A captured cycle naming a tag that exists at another commit is refused and nothing is pushed',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('a captured cycle of both tags, alpha pushed at that commit, then a later commit checked out')(
        'repo',
        () =>
          Effect.gen(function*() {
            const repo = yield* releasedRepo
            yield* captureCycle(repo)
            yield* pushAlphaAs(repo, 'older release')
            const older = yield* git(repo.root, 'rev-parse', 'HEAD')
            yield* git(repo.root, ...SEED_IDENTITY, 'commit', '-q', '--allow-empty', '-m', 'chore: later')
            return { ...repo, older }
          }),
      ),
      When('tag runs on that captured file')('outcome', (s) => tagCaptured(s.repo)),
      Then('tag refuses, naming the tag and both commits, and origin gains no tag')((s) =>
        Effect.gen(function*() {
          const head = yield* git(s.repo.root, 'rev-parse', 'HEAD')
          Result.match(s.outcome, {
            onFailure: (refusal) =>
              expect(refusal).toMatchObject({
                _tag: 'TagAtOtherCommit',
                tag: ALPHA,
                expected: head,
                found: s.repo.older,
              }),
            onSuccess: (decision) => expect.fail(`expected a refusal, got ${JSON.stringify(decision)}`),
          })
          expect(yield* pushedTags(s.repo)).toEqual([`${ALPHA}|${SEED}|${s.repo.older}`])
        })
      ),
    ),
  )
})
