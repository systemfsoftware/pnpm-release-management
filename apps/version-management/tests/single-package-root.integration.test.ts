import { NodeServices } from '@effect/platform-node'
import { ChangesetsPortLive } from '@systemfsoftware/changesets-adapter'
import { Cell } from '@systemfsoftware/effect-cell-types'
import { Gherkin, Given, it, layer, makeFeature, Then, When } from '@systemfsoftware/effect-gherkin-spec'
import { GitRef, RelativePath, RepoRoot } from '@systemfsoftware/release-language'
import { bumpCell, BumpInput } from '@systemfsoftware/version-engine'
import {
  ChangelogStoreLive,
  ChangesetStoreLive,
  SurfaceStoreLive,
  WorkspaceStoreLive,
} from '@systemfsoftware/workspace-adapter'
import { Effect, Layer } from 'effect'
import { FileSystem } from 'effect/FileSystem'
import { Path } from 'effect/Path'
import * as S from 'effect/Schema'
import * as Stream from 'effect/Stream'
import { ChildProcess } from 'effect/unstable/process'
import { expect } from 'vitest'
import { RootManifest } from './__fixtures__/single-package-root.schema.js'

const Feature = makeFeature({ it, layer })

const REPOSITORY = new URL('../../../', import.meta.url).pathname

const request = S.decodeUnknownEffect(BumpInput)({
  strategy: 'changesets',
  changelogDir: '.changeset/changelogs',
  manifest: { file: 'package.json', surface: { kind: 'json', path: 'package.json' } },
  surfaces: [],
})

const SUMMARY = 'The root package grows a public export.'

const FILES: ReadonlyArray<readonly [string, string]> = [
  ['package.json', '{\n  "name": "@e2e/single",\n  "version": "1.0.0"\n}\n'],
  ['pnpm-workspace.yaml', 'versioning:\n  changelog:\n    storage: repository\n'],
  ['CHANGELOG.md', '# Changelog\n'],
  ['.changeset/README.md', '# Changesets\n'],
  ['.changeset/grow.md', `---\n"@e2e/single": minor\n---\n\n${SUMMARY}\n`],
]

const repository = Effect.gen(function*() {
  const fs = yield* FileSystem
  const path = yield* Path
  const root = yield* fs.makeTempDirectoryScoped({ prefix: 'version-management-single-package-' })
  yield* Effect.forEach(FILES, ([file, text]) =>
    Effect.gen(function*() {
      const full = path.join(root, file)
      yield* fs.makeDirectory(path.dirname(full), { recursive: true })
      yield* fs.writeFileString(full, text)
    }), { discard: true })
  yield* fs.copyFile(path.join(REPOSITORY, 'dprint.json'), path.join(root, 'dprint.json'))
  return RepoRoot.make(root)
})

const storesAt = (root: RepoRoot) =>
  Layer.mergeAll(
    WorkspaceStoreLive(root),
    SurfaceStoreLive(root),
    ChangelogStoreLive(root),
    ChangesetsPortLive({ root, base: GitRef.make('main') }),
    ChangesetStoreLive({ root, changesetDir: RelativePath.make('.changeset') }),
  ).pipe(Layer.provide(NodeServices.layer))

const versionPendingIntents = (root: RepoRoot) =>
  Effect.flatMap(request, (input) => Cell.run(Cell.provide(bumpCell, storesAt(root)), input))

const fileOf = (root: RepoRoot, file: string) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem
    const path = yield* Path
    return yield* fs.readFileString(path.join(root, file))
  })

const existsAt = (root: RepoRoot, file: string) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem
    const path = yield* Path
    return yield* fs.exists(path.join(root, file))
  })

const markdownFormatCheck = (root: RepoRoot, file: string) =>
  Effect.scoped(
    Effect.gen(function*() {
      const handle = yield* ChildProcess.make(
        'dprint',
        ['check', file],
        { cwd: root, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' },
      )
      const [stdout, stderr, code] = yield* Effect.all(
        [
          handle.stdout.pipe(Stream.decodeText, Stream.mkString),
          handle.stderr.pipe(Stream.decodeText, Stream.mkString),
          handle.exitCode,
        ],
        { concurrency: 3 },
      )
      return { code, output: `${stdout}${stderr}` }
    }),
  )

Feature('Versioning a repository whose only package is its root').body(({ scenario }) => {
  scenario(
    'An intent naming the root package bumps it and writes the root changelog',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('a single package repository with a minor intent for the root package')('root', () => repository),
      When('the pending intent is versioned')('decision', (s) => versionPendingIntents(s.root)),
      Then('the root manifest and changelog carry the new version, and the intent is consumed')((s) =>
        Effect.gen(function*() {
          expect(s.decision._tag).toBe('VersionBumped')
          const manifest = yield* S.decodeUnknownEffect(RootManifest)(yield* fileOf(s.root, 'package.json'))
          expect(manifest).toEqual({ name: '@e2e/single', version: '1.1.0' })
          const changelog = yield* fileOf(s.root, 'CHANGELOG.md')
          expect(changelog).toContain('## 1.1.0')
          expect(changelog).toContain(SUMMARY)
          expect(yield* existsAt(s.root, '.changeset/grow.md')).toBe(false)
          const verdict = yield* markdownFormatCheck(s.root, 'CHANGELOG.md')
          expect(verdict.output).toBe('')
          expect(verdict.code).toBe(0)
        })
      ),
    ),
  )
})
