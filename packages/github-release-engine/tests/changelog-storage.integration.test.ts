import { NodeServices } from '@effect/platform-node'
import { Cell } from '@systemfsoftware/effect-cell-types'
import { Gherkin, Given, it, layer, makeFeature, Then, When } from '@systemfsoftware/effect-gherkin-spec'
import { githubReleaseCell } from '@systemfsoftware/github-release-engine'
import { RepoRoot } from '@systemfsoftware/release-language'
import { WorkspaceStoreLive } from '@systemfsoftware/workspace-adapter'
import { Effect, Layer } from 'effect'
import { FileSystem } from 'effect/FileSystem'
import { Path } from 'effect/Path'
import { expect, vi } from 'vitest'
import { makeFakeCycleStore } from './__fixtures__/FakeCycleStore.js'
import { makeFakeForge } from './__fixtures__/FakeForge.js'
import { makeFakeGit } from './__fixtures__/FakeGit.js'

const Feature = makeFeature({ it, layer })

const SPAWNS_REAL_PNPM_TIMEOUT_MS = 30_000
vi.setConfig({ testTimeout: SPAWNS_REAL_PNPM_TIMEOUT_MS })

const FILES: ReadonlyArray<readonly [string, string]> = [
  ['package.json', '{\n  "name": "@e2e/root",\n  "private": true,\n  "version": "0.0.0"\n}\n'],
  ['pnpm-workspace.yaml', 'packages:\n  - packages/*\nversioning:\n  changelog:\n    storage: repository\n'],
  ['packages/alpha/package.json', '{\n  "name": "@e2e/alpha",\n  "version": "1.1.0"\n}\n'],
  [
    'packages/alpha/CHANGELOG.md',
    '\r\n<!-- generated -->\r\n# @e2e/alpha\r\n\r\nAll notable changes.\r\n\r\n## 1.1.0\r\n\r\nalpha grows a public export\r\n\r\n## 1.0.0\r\n\r\n- first release\r\n',
  ],
  ['packages/beta/package.json', '{\n  "name": "@e2e/beta",\n  "version": "1.0.1"\n}\n'],
  ['packages/beta/CHANGELOG.md', '@e2e/beta\n=========\n\n## 1.0.1\n\nbeta fixes a bug\n'],
]

const repository = Effect.gen(function*() {
  const fs = yield* FileSystem
  const path = yield* Path
  const root = yield* fs.makeTempDirectoryScoped({ prefix: 'changelog-storage-' })
  yield* Effect.forEach(FILES, ([file, text]) =>
    Effect.gen(function*() {
      const full = path.join(root, file)
      yield* fs.makeDirectory(path.dirname(full), { recursive: true })
      yield* fs.writeFileString(full, text)
    }), { discard: true })
  return RepoRoot.make(root)
})

const releaseNotesAt = (root: RepoRoot) =>
  Effect.gen(function*() {
    const forge = makeFakeForge()
    const releaseLayer = Layer.mergeAll(
      WorkspaceStoreLive(root).pipe(Layer.provide(NodeServices.layer)),
      makeFakeGit({ tags: [] }),
      makeFakeCycleStore().layer,
      forge.layer,
    )
    yield* Cell.run(Cell.provide(githubReleaseCell, releaseLayer), { assert: false, dryRun: false })
    return Object.fromEntries(forge.calls.created.map((release) => [release.tag, release.body]))
  })

Feature('Release notes come from each member CHANGELOG.md').body(({ scenario }) => {
  scenario(
    'Each release carries only its version section, whatever precedes it and whatever the line endings',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('a CRLF changelog with a preamble and an earlier version, and one with a setext title')(
        'root',
        () => repository,
      ),
      When('the releases are created')('notes', (s) => releaseNotesAt(s.root)),
      Then('every release holds its own section')((s) =>
        Effect.sync(() => {
          expect(s.notes).toEqual({
            '@e2e/alpha@v1.1.0': '## 1.1.0\n\nalpha grows a public export',
            '@e2e/beta@v1.0.1': '## 1.0.1\n\nbeta fixes a bug',
          })
        })
      ),
    ),
  )
})
