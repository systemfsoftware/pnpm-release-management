import { NodeServices } from '@effect/platform-node'
import { Cell } from '@systemfsoftware/effect-cell-types'
import { Gherkin, Given, it, layer, makeFeature, Then, When } from '@systemfsoftware/effect-gherkin-spec'
import { RepoRoot } from '@systemfsoftware/release-language'
import { pinRootManifestCell, PinRootManifestInput } from '@systemfsoftware/version-engine'
import { SurfaceStoreLive, WorkspaceStoreLive } from '@systemfsoftware/workspace-adapter'
import { Effect, Layer } from 'effect'
import { FileSystem } from 'effect/FileSystem'
import { Path } from 'effect/Path'
import * as S from 'effect/Schema'
import { expect } from 'vitest'

const Feature = makeFeature({ it, layer })

const manifest = (fields: Readonly<Record<string, unknown>>): string => `${JSON.stringify(fields, null, 2)}\n`

const repository = (text: string) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem
    const path = yield* Path
    const root = yield* fs.makeTempDirectoryScoped({ prefix: 'pin-root-manifest-' })
    yield* fs.writeFileString(path.join(root, 'package.json'), text)
    return root
  })

const pin = (root: string, request: Readonly<Record<string, unknown>>) =>
  Effect.gen(function*() {
    const repoRoot = yield* S.decodeUnknownEffect(RepoRoot)(root)
    const input = yield* S.decodeUnknownEffect(PinRootManifestInput)({ manifest: 'package.json', ...request })
    const live = Layer.mergeAll(WorkspaceStoreLive(repoRoot), SurfaceStoreLive(repoRoot)).pipe(
      Layer.provide(NodeServices.layer),
    )
    return yield* Cell.run(Cell.provide(pinRootManifestCell, live), input)
  }).pipe(
    Effect.match({
      onFailure: (refusal) => ({ _tag: 'refused' as const, refusal }),
      onSuccess: (decision) => ({ _tag: 'decided' as const, decision }),
    }),
  )

const storedManifest = (root: string) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem
    const path = yield* Path
    return yield* fs.readFileString(path.join(root, 'package.json'))
  })

const BEHIND = manifest({ name: 'app', version: '1.0.0' })
const PINNED = manifest({ name: 'app', version: '1.2.3', optionalDependencies: { 'app-linux-x64': '1.2.3' } })
const UNUSABLE = manifest({ name: 'app', version: 'bogus' })
const REPIN = { requestedVersion: '1.2.3', suffixes: ['linux-x64'] }

const DUPLICATE_SUFFIX = 'target suffix "linux-x64" is declared more than once'

const refusesWith = (text: string, request: Readonly<Record<string, unknown>>, refusal: Record<string, unknown>) =>
  Gherkin.Do.pipe(
    Given('a root manifest on disk')('root', () => repository(text)),
    When('the root manifest is pinned')('outcome', (s) => pin(s.root, request)),
    Then('the pin is refused and the file is untouched')((s) =>
      Effect.gen(function*() {
        expect(s.outcome).toMatchObject({ _tag: 'refused', refusal })
        expect(yield* storedManifest(s.root)).toEqual(text)
      })
    ),
  )

Feature('Pinning the root manifest').body(({ scenario }) => {
  scenario(
    'A repin persists the rewritten manifest',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('a root manifest behind the requested version')('root', () => repository(BEHIND)),
      When('the root manifest is pinned')('outcome', (s) => pin(s.root, REPIN)),
      Then('the pins and the version are on disk')((s) =>
        Effect.gen(function*() {
          expect(s.outcome).toMatchObject({
            _tag: 'decided',
            decision: { _tag: 'WorkspaceVersionRepinned', version: '1.2.3', pins: ['app-linux-x64'] },
          })
          expect(yield* storedManifest(s.root)).toEqual(PINNED)
        })
      ),
    ),
  )

  scenario(
    'A dry run reports the repin without persisting',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('a root manifest behind the requested version')('root', () => repository(BEHIND)),
      When('the root manifest is pinned as a dry run')('outcome', (s) => pin(s.root, { ...REPIN, dryRun: true })),
      Then('the repin is reported and the file is untouched')((s) =>
        Effect.gen(function*() {
          expect(s.outcome).toMatchObject({ decision: { _tag: 'WorkspaceVersionRepinned' } })
          expect(yield* storedManifest(s.root)).toEqual(BEHIND)
        })
      ),
    ),
  )

  scenario(
    'An already-pinned manifest reports current',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('a root manifest already carrying the requested pins')('root', () => repository(PINNED)),
      When('the root manifest is pinned')('outcome', (s) => pin(s.root, REPIN)),
      Then('the stored text is returned byte-identically')((s) =>
        Effect.gen(function*() {
          expect(s.outcome).toMatchObject({ decision: { _tag: 'WorkspaceVersionAlreadyCurrent', text: PINNED } })
          expect(yield* storedManifest(s.root)).toEqual(PINNED)
        })
      ),
    ),
  )

  scenario(
    'An unusable version is refused',
    { scenarioLayer: NodeServices.layer },
    refusesWith(UNUSABLE, { ...REPIN, requestedVersion: 'nope' }, { _tag: 'PinVersionUnusable', given: 'nope' }),
  )

  scenario(
    'A typoed version is refused over a usable declared version',
    { scenarioLayer: NodeServices.layer },
    refusesWith(BEHIND, { ...REPIN, requestedVersion: '1.0.0.0-typo' }, {
      _tag: 'PinVersionUnusable',
      given: '1.0.0.0-typo',
    }),
  )

  scenario(
    'Pinning without a distribution is refused',
    { scenarioLayer: NodeServices.layer },
    refusesWith(BEHIND, { requestedVersion: '1.2.3' }, { _tag: 'PinDistributionMissing' }),
  )

  scenario(
    'An unreadable manifest is refused',
    { scenarioLayer: NodeServices.layer },
    refusesWith('not json{{{', REPIN, { _tag: 'PinManifestInvalid' }),
  )

  scenario(
    'Two targets sharing a suffix are refused before any pin is written',
    { scenarioLayer: NodeServices.layer },
    refusesWith(BEHIND, { ...REPIN, suffixes: ['linux-x64', 'linux-x64'] }, {
      _tag: 'SchemaError',
      message: expect.stringContaining(DUPLICATE_SUFFIX),
    }),
  )
})
