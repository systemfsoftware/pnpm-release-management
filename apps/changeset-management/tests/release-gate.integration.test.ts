import { NodeServices } from '@effect/platform-node'
import { ChangesetsPortLive } from '@systemfsoftware/changesets-adapter'
import { Cell } from '@systemfsoftware/effect-cell-types'
import { Gherkin, Given, it, layer, makeFeature, Then, When } from '@systemfsoftware/effect-gherkin-spec'
import { ReleaseConfigStore, RepoRoot } from '@systemfsoftware/release-language'
import { bumpCell, bumpInputOf } from '@systemfsoftware/version-engine'
import {
  ChangelogStoreLive,
  ChangesetStoreLive,
  ReleaseConfigStoreLive,
  SurfaceStoreLive,
  WorkspaceStoreLive,
} from '@systemfsoftware/workspace-adapter'
import { Effect, Layer } from 'effect'
import { FileSystem } from 'effect/FileSystem'
import { Path } from 'effect/Path'
import * as Stream from 'effect/Stream'
import { ChildProcess } from 'effect/unstable/process'
import { expect, vi } from 'vitest'

const Feature = makeFeature({ it, layer })

const SPAWNS_REAL_GIT_TIMEOUT_MS = 30_000
vi.setConfig({ testTimeout: SPAWNS_REAL_GIT_TIMEOUT_MS })

const CLI = new URL('../dist/main.js', import.meta.url).pathname

const IDENTITY = ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false']

const run = (cwd: string, program: string, args: ReadonlyArray<string>) =>
  Effect.scoped(
    Effect.gen(function*() {
      const handle = yield* ChildProcess.make(program, args, {
        cwd,
        stdin: 'ignore',
        stdout: 'pipe',
        stderr: 'pipe',
      })
      const [stdout, stderr, code] = yield* Effect.all(
        [
          handle.stdout.pipe(Stream.decodeText, Stream.mkString),
          handle.stderr.pipe(Stream.decodeText, Stream.mkString),
          handle.exitCode,
        ],
        { concurrency: 3 },
      )
      return { code, stdout, stderr }
    }),
  )

const git = (cwd: string, ...args: ReadonlyArray<string>) =>
  Effect.flatMap(run(cwd, 'git', [...IDENTITY, ...args]), (out) => {
    if (out.code !== 0) return Effect.die(new Error(`git ${args.join(' ')} exited ${out.code}: ${out.stderr}`))
    return Effect.succeed(out.stdout.trim())
  })

const intent = (entries: Readonly<Record<string, string>>, summary = 'Fixes a thing.') =>
  ['---', ...Object.entries(entries).map(([name, bump]) => `"${name}": ${bump}`), '---', '', summary, ''].join('\n')

const manifest = (name: string) => `${JSON.stringify({ name, version: '1.0.0', main: 'index.js' }, null, 2)}\n`

const RELEASE_CONFIG = `${
  JSON.stringify(
    {
      base: 'main',
      branch: 'changeset-release/main',
      versioning: { strategy: 'changesets' },
      gate: { strategy: 'paths' },
    },
    null,
    2,
  )
}\n`

const BASE_FILES: ReadonlyArray<readonly [string, string]> = [
  ['package.json', '{\n  "name": "@t/root",\n  "private": true\n}\n'],
  ['pnpm-workspace.yaml', 'packages:\n  - packages/*\n'],
  ['release.jsonc', RELEASE_CONFIG],
  ['packages/a/package.json', manifest('@t/a')],
  ['packages/a/index.js', 'export const a = 1\n'],
  ['packages/b/package.json', manifest('@t/b')],
  ['packages/b/index.js', 'export const b = 1\n'],
  ['.changeset/README.md', '# Changesets\n'],
  ['.changeset/AGENTS.md', '# Agent notes\n'],
]

const write = (root: string, files: ReadonlyArray<readonly [string, string]>) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem
    const path = yield* Path
    yield* Effect.forEach(files, ([file, text]) =>
      Effect.gen(function*() {
        yield* fs.makeDirectory(path.dirname(path.join(root, file)), { recursive: true })
        yield* fs.writeFileString(path.join(root, file), text)
      }), { discard: true })
  })

const commitAll = (root: string, message: string) =>
  Effect.gen(function*() {
    yield* git(root, 'add', '-A')
    yield* git(root, 'commit', '-q', '--allow-empty', '-m', message)
    return yield* git(root, 'rev-parse', 'HEAD')
  })

const repositoryFrom = (
  baseFiles: ReadonlyArray<readonly [string, string]>,
  pending: ReadonlyArray<readonly [string, string]>,
) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem
    const root = yield* fs.makeTempDirectoryScoped({ prefix: 'changeset-management-gate-' })
    yield* git(root, 'init', '-q', '-b', 'main')
    yield* write(root, baseFiles)
    yield* commitAll(root, 'base')
    yield* write(root, pending)
    yield* commitAll(root, 'pending intents')
    return root
  })

const repository = (pending: ReadonlyArray<readonly [string, string]>) => repositoryFrom(BASE_FILES, pending)

const topicBranch = (root: string, files: ReadonlyArray<readonly [string, string]>) =>
  Effect.gen(function*() {
    yield* git(root, 'checkout', '-q', '-b', 'topic', 'main')
    yield* write(root, files)
    yield* commitAll(root, 'topic')
    return root
  })

const topicBranchRemoving = (
  root: string,
  files: ReadonlyArray<readonly [string, string]>,
  remove: ReadonlyArray<string>,
) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem
    const path = yield* Path
    yield* git(root, 'checkout', '-q', '-b', 'topic', 'main')
    yield* write(root, files)
    yield* Effect.forEach(remove, (file) => fs.remove(path.join(root, file)), { discard: true })
    yield* commitAll(root, 'topic')
    return root
  })

const storesAt = (root: RepoRoot) =>
  Effect.gen(function*() {
    const configs = yield* ReleaseConfigStore
    const release = yield* configs.loadConfig(root)
    return {
      release,
      layer: Layer.mergeAll(
        WorkspaceStoreLive(root),
        SurfaceStoreLive(root),
        ChangelogStoreLive(root),
        ChangesetsPortLive({ root, base: release.base }),
        ChangesetStoreLive({ root, changesetDir: release.changesetDir }),
      ),
    }
  }).pipe(Effect.provide(ReleaseConfigStoreLive))

const versionPending = (root: string) =>
  Effect.gen(function*() {
    const stores = yield* storesAt(RepoRoot.make(root))
    const request = bumpInputOf(stores.release)
    if (request.strategy === 'pnpm') return yield* Effect.die(new Error('this fixture versions with changesets'))
    yield* Cell.run(Cell.provide(bumpCell, stores.layer), request)
  })

const releaseBranch = (root: string, from: string) =>
  Effect.gen(function*() {
    yield* git(root, 'checkout', '-q', '-B', 'changeset-release/main', from)
    yield* versionPending(root)
    return yield* commitAll(root, 'chore(release): version packages')
  })

const queueDraft = (root: string, main: string, head: string) =>
  Effect.gen(function*() {
    yield* git(root, 'checkout', '-q', '-B', 'mergify/merge-queue/0123abcd', main)
    yield* git(root, 'merge', '-q', '--no-ff', '--no-edit', head)
    return yield* git(root, 'rev-parse', 'HEAD')
  })

const gate = (root: string, base: string) =>
  Effect.map(run(root, 'node', [CLI, 'check', base]), (out) => ({
    ok: out.code === 0,
    text: `${out.stdout}${out.stderr}`,
  }))

const PENDING = [['.changeset/fix-a.md', intent({ '@t/a': 'patch' })]] as const

const SINGLE_RELEASE_CONFIG = `${
  JSON.stringify(
    {
      base: 'main',
      branch: 'changeset-release/main',
      versioning: { strategy: 'changesets' },
      gate: { strategy: 'paths' },
    },
    null,
    2,
  )
}\n`

const SINGLE_BASE_FILES: ReadonlyArray<readonly [string, string]> = [
  ['package.json', '{\n  "name": "@t/single",\n  "version": "1.0.0",\n  "main": "src/index.js"\n}\n'],
  ['pnpm-workspace.yaml', 'versioning:\n  changelog:\n    storage: repository\n'],
  ['release.jsonc', SINGLE_RELEASE_CONFIG],
  ['CHANGELOG.md', '# Changelog\n'],
  ['.changeset/README.md', '# Changesets\n'],
  ['src/index.js', 'export const single = 1\n'],
]

const SINGLE_GROWTH = [['src/index.js', 'export const single = 2\n']] as const

const SINGLE_PENDING = [
  ...SINGLE_GROWTH,
  ['.changeset/grow-single.md', intent({ '@t/single': 'minor' }, 'The root package grows.')],
] as const

const passes =
  (...fragments: ReadonlyArray<string>) => (s: { readonly report: { readonly ok: boolean; readonly text: string } }) =>
    Effect.sync(() => {
      expect(s.report.text).not.toContain('::error')
      expect(s.report.ok).toBe(true)
      for (const fragment of fragments) expect(s.report.text).toContain(fragment)
    })

const refuses =
  (...fragments: ReadonlyArray<string>) => (s: { readonly report: { readonly ok: boolean; readonly text: string } }) =>
    Effect.sync(() => {
      expect(s.report.ok).toBe(false)
      for (const fragment of fragments) expect(s.report.text).toContain(fragment)
    })

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`

const member = (name: string, version: string, extra: Readonly<Record<string, unknown>> = {}) =>
  json({ name, version, main: 'index.js', ...extra })

const DEPENDS_ON_A = { dependencies: { '@t/a': 'workspace:*' } }

const PNPM_BASE_FILES: ReadonlyArray<readonly [string, string]> = [
  ['package.json', json({ name: '@t/root', private: true })],
  ['pnpm-workspace.yaml', 'packages:\n  - packages/*\nversioning:\n  changelog:\n    storage: repository\n'],
  [
    'release.jsonc',
    json({
      base: 'main',
      branch: 'changeset-release/main',
      versioning: { surfaces: [{ kind: 'json', path: 'plugin.json', package: '@t/a' }] },
      gate: { strategy: 'paths' },
    }),
  ],
  ['plugin.json', json({ name: 'plugin', version: '1.0.0' })],
  ['packages/a/package.json', member('@t/a', '1.0.0')],
  ['packages/a/index.js', 'export const a = 1\n'],
  ['packages/b/package.json', member('@t/b', '1.0.0', { ...DEPENDS_ON_A, type: 'module' })],
  ['packages/b/index.js', 'export const b = 1\n'],
  ['.changeset/README.md', '# Changesets\n'],
]

const ledger = (version: string) => `"@t/a@${version}":\n  dir: packages/a\n  intents:\n    - fix-a\n`

const memberRewrittenInAnotherKeyOrder = (name: string, version: string, extra: Readonly<Record<string, unknown>>) =>
  json({ type: 'module', name, version, main: 'index.js', ...extra })

const PNPM_RELEASE: ReadonlyArray<readonly [string, string]> = [
  ['.changeset/ledger.yaml', ledger('1.0.1')],
  ['plugin.json', json({ name: 'plugin', version: '1.0.1' })],
  ['packages/a/package.json', member('@t/a', '1.0.1')],
  ['packages/a/CHANGELOG.md', '# @t/a\n\n## 1.0.1\n\n### Patch Changes\n\n- Fixes a thing.\n'],
  ['packages/b/package.json', memberRewrittenInAnotherKeyOrder('@t/b', '1.0.1', DEPENDS_ON_A)],
  ['packages/b/CHANGELOG.md', '# @t/b\n\n## 1.0.1\n'],
]

const CONSUMED = ['.changeset/fix-a.md'] as const

const pnpmReleaseBranch = (
  files: ReadonlyArray<readonly [string, string]>,
  consumed: ReadonlyArray<string>,
) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem
    const path = yield* Path
    const root = yield* repositoryFrom(PNPM_BASE_FILES, PENDING)
    yield* git(root, 'checkout', '-q', '-b', 'changeset-release/main', 'main')
    yield* write(root, files)
    yield* Effect.forEach(consumed, (file) => fs.remove(path.join(root, file)), { discard: true })
    yield* commitAll(root, 'chore(release): version packages')
    return root
  })

const REVERT_BASE_FILES: ReadonlyArray<readonly [string, string]> = [
  ['package.json', json({ name: '@t/root', private: true })],
  ['pnpm-workspace.yaml', 'packages:\n  - packages/*\n'],
  ['release.jsonc', RELEASE_CONFIG],
  ['LICENSE', 'root licence\n'],
  ['packages/a/package.json', member('@t/a', '1.0.0', { dependencies: { left: '^1.0.0' } })],
  ['packages/a/index.js', 'export const a = 1\n'],
  ['.changeset/README.md', '# Changesets\n'],
]

const REVERT_MAIN_FILES: ReadonlyArray<readonly [string, string]> = [
  ['packages/a/index.js', 'export const a = 2\n'],
  ['.changeset/revert-me.md', intent({ '@t/a': 'major' })],
]

const REVERT_BRANCH_FILES: ReadonlyArray<readonly [string, string]> = [
  ['packages/a/index.js', 'export const a = 1\n'],
]

interface RevertOptions {
  readonly baseFiles?: ReadonlyArray<readonly [string, string]>
  readonly mainFiles?: ReadonlyArray<readonly [string, string]>
  readonly branchFiles?: ReadonlyArray<readonly [string, string]>
  readonly remove?: ReadonlyArray<string>
  readonly tag?: boolean
  readonly tagName?: string
  readonly split?: boolean
}

const revertRepository = (options: RevertOptions = {}) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem
    const path = yield* Path
    const root = yield* fs.makeTempDirectoryScoped({ prefix: 'changeset-management-revert-' })
    yield* git(root, 'init', '-q', '-b', 'main')
    yield* write(root, options.baseFiles ?? REVERT_BASE_FILES)
    yield* commitAll(root, 'base')
    if (options.tag !== false) {
      yield* git(root, 'tag', options.tagName ?? '@t/a@v1.0.0')
    }
    yield* write(root, options.mainFiles ?? REVERT_MAIN_FILES)
    yield* commitAll(root, 'unreleased change')
    yield* git(root, 'checkout', '-q', '-b', 'topic', 'main')
    const branchFiles = options.branchFiles ?? REVERT_BRANCH_FILES
    const remove = options.remove ?? ['.changeset/revert-me.md']
    const removeFiles = () => Effect.forEach(remove, (file) => fs.remove(path.join(root, file)), { discard: true })
    if (options.split === true) {
      yield* write(root, branchFiles)
      yield* commitAll(root, 'revert source')
      yield* removeFiles()
      yield* commitAll(root, 'remove intent')
    } else {
      yield* write(root, branchFiles)
      yield* removeFiles()
      yield* commitAll(root, 'revert change')
    }
    return root
  })

const replacing = (file: string, text: string): ReadonlyArray<readonly [string, string]> => [
  ...PNPM_RELEASE.filter(([name]) => name !== file),
  [file, text],
]

Feature('The changeset gate re-derives release commits in a real repository').body(({ scenario }) => {
  scenario(
    'A queue draft holding the real release commit passes on a merge-queue branch',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('a main with a pending intent and a queue draft merging the release commit the bump wrote')(
        'root',
        () =>
          Effect.gen(function*() {
            const root = yield* repository(PENDING)
            const release = yield* releaseBranch(root, 'main')
            yield* queueDraft(root, 'main', release)
            return root
          }),
      ),
      When('the gate checks the draft against main')('report', (s) => gate(s.root, 'main')),
      Then('it passes naming the released package')(passes('released by a verified release commit — @t/a')),
    ),
  )

  scenario(
    'A change under a single-package root with no intent is refused',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('a repository whose only package is its root, with a change to src on a topic branch')(
        'root',
        () =>
          Effect.gen(function*() {
            const root = yield* repositoryFrom(SINGLE_BASE_FILES, [])
            return yield* topicBranch(root, SINGLE_GROWTH)
          }),
      ),
      When('the gate checks the branch against main')('report', (s) => gate(s.root, 'main')),
      Then('it refuses and asks for an intent naming the root package')(refuses('no intent names: @t/single')),
    ),
  )

  scenario(
    'A change under a single-package root passes once an intent names it',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('a repository whose only package is its root, with a change and an intent on a topic branch')(
        'root',
        () =>
          Effect.gen(function*() {
            const root = yield* repositoryFrom(SINGLE_BASE_FILES, [])
            return yield* topicBranch(root, SINGLE_PENDING)
          }),
      ),
      When('the gate checks the branch against main')('report', (s) => gate(s.root, 'main')),
      Then('it passes naming the root package')(passes('@t/single')),
    ),
  )

  scenario(
    'A release commit that bumped the root package replays with the root changelog',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('a release branch holding the bump the root intent wrote')(
        'root',
        () =>
          Effect.gen(function*() {
            const root = yield* repositoryFrom(SINGLE_BASE_FILES, SINGLE_PENDING)
            yield* releaseBranch(root, 'main')
            return root
          }),
      ),
      When('the gate checks the release branch against main')('report', (s) => gate(s.root, 'main')),
      Then('it passes naming the root package released')(passes('released by a verified release commit — @t/single')),
    ),
  )

  scenario(
    'A pnpm release commit passes, the dependent with no ledger entry included',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('a pnpm repository with a release branch')('root', () => pnpmReleaseBranch(PNPM_RELEASE, CONSUMED)),
      When('the gate checks the release branch against main')('report', (s) => gate(s.root, 'main')),
      Then('the gate answers for what the commit holds')(passes('released by a verified release commit — @t/a, @t/b')),
    ),
  )

  scenario(
    'A pnpm beta release commit that keeps its changesets passes',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('a pnpm repository with a release branch')(
        'root',
        () => pnpmReleaseBranch(replacing('.changeset/ledger.yaml', ledger('1.0.1')), []),
      ),
      When('the gate checks the release branch against main')('report', (s) => gate(s.root, 'main')),
      Then('the gate answers for what the commit holds')(passes('released by a verified release commit — @t/a, @t/b')),
    ),
  )

  scenario(
    'A pnpm release commit that also changes source is refused',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('a pnpm repository with a release branch')(
        'root',
        () => pnpmReleaseBranch([...PNPM_RELEASE, ['packages/a/index.js', 'export const a = 2\n']], CONSUMED),
      ),
      When('the gate checks the release branch against main')('report', (s) => gate(s.root, 'main')),
      Then('the gate answers for what the commit holds')(
        refuses('differ from the replayed release', 'packages/a/index.js'),
      ),
    ),
  )

  scenario(
    'A version raised by hand, with no ledger entry and no released dependency, is refused',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('a pnpm repository with a release branch')(
        'root',
        () => pnpmReleaseBranch(replacing('.changeset/ledger.yaml', ledger('9.9.9')), CONSUMED),
      ),
      When('the gate checks the release branch against main')('report', (s) => gate(s.root, 'main')),
      Then('the gate answers for what the commit holds')(refuses('packages/a/package.json', 'packages/b/package.json')),
    ),
  )

  scenario(
    'A manifest whose release also changes a dependency is refused',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('a pnpm repository with a release branch')(
        'root',
        () =>
          pnpmReleaseBranch(
            replacing(
              'packages/b/package.json',
              member('@t/b', '1.0.1', { dependencies: { '@t/a': 'workspace:*', left: '1.0.0' } }),
            ),
            CONSUMED,
          ),
      ),
      When('the gate checks the release branch against main')('report', (s) => gate(s.root, 'main')),
      Then('the gate answers for what the commit holds')(
        refuses('differ from the replayed release', 'packages/b/package.json'),
      ),
    ),
  )

  scenario(
    'A pnpm release commit that leaves a surface behind is refused',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('a pnpm repository with a release branch')(
        'root',
        () => pnpmReleaseBranch(replacing('plugin.json', json({ name: 'plugin', version: '1.0.0' })), CONSUMED),
      ),
      When('the gate checks the release branch against main')('report', (s) => gate(s.root, 'main')),
      Then('the gate answers for what the commit holds')(refuses('differ from the replayed release', 'plugin.json')),
    ),
  )

  scenario(
    'Reverting an unreleased change and its intent passes',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('a branch reverting a merged change and deleting its intent')('root', () => revertRepository()),
      When('the gate checks the branch against main')('report', (s) => gate(s.root, 'main')),
      Then('the gate passes')(passes()),
    ),
  )

  scenario(
    'Reverting an unreleased change split across two commits passes',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('a branch reverting the source and the intent in separate commits')(
        'root',
        () => revertRepository({ split: true }),
      ),
      When('the gate checks the branch against main')('report', (s) => gate(s.root, 'main')),
      Then('the gate passes')(passes()),
    ),
  )

  scenario(
    'A revert that leaves one source file changed is refused',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('a branch whose head differs from the release tag in one source file')(
        'root',
        () => revertRepository({ branchFiles: [['packages/a/index.js', 'export const a = 3\n']] }),
      ),
      When('the gate checks the branch against main')('report', (s) => gate(s.root, 'main')),
      Then('the gate names the file and refuses')(
        refuses('drops releases', 'files differ from the tag', 'packages/a/index.js'),
      ),
    ),
  )

  scenario(
    'A revert that leaves a runtime dependency range changed is refused',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('a branch whose head keeps a different runtime dependency range')(
        'root',
        () =>
          revertRepository({
            mainFiles: [
              ...REVERT_MAIN_FILES,
              ['packages/a/package.json', member('@t/a', '1.0.0', { dependencies: { left: '^1.1.0' } })],
            ],
          }),
      ),
      When('the gate checks the branch against main')('report', (s) => gate(s.root, 'main')),
      Then('the gate names the dependency range and refuses')(
        refuses('drops releases', 'runtime manifest differs from the tag', 'dependencies.left'),
      ),
    ),
  )

  scenario(
    'A revert whose outside license file changed is refused',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('a branch whose root license differs from the release tag')(
        'root',
        () => revertRepository({ mainFiles: [...REVERT_MAIN_FILES, ['LICENSE', 'root licence changed\n']] }),
      ),
      When('the gate checks the branch against main')('report', (s) => gate(s.root, 'main')),
      Then('the gate names the outside file and refuses')(
        refuses('drops releases', 'outside files that reach the tarball differ from the tag', 'LICENSE'),
      ),
    ),
  )

  scenario(
    'A dropped intent passes only when the change that added it is undone',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('a branch that deletes only the intent, leaving its shared build change in place')(
        'fixture',
        () =>
          Effect.gen(function*() {
            const fs = yield* FileSystem
            const path = yield* Path
            const root = yield* fs.makeTempDirectoryScoped({ prefix: 'changeset-management-f1-' })
            yield* git(root, 'init', '-q', '-b', 'main')
            yield* write(root, REVERT_BASE_FILES)
            yield* commitAll(root, 'base')
            yield* git(root, 'tag', '@t/a@v1.0.0')
            yield* write(root, [
              ['packages/toolchain/tsdown-config/src/quiet-build.js', 'export const quiet = true\n'],
              ['.changeset/planted-owed.md', intent({ '@t/a': 'patch' })],
            ])
            const added = yield* commitAll(root, 'unreleased shared change')
            yield* git(root, 'checkout', '-q', '-b', 'topic', 'main')
            yield* fs.remove(path.join(root, '.changeset/planted-owed.md'))
            yield* commitAll(root, 'drop intent only')
            return { root, added }
          }),
      ),
      When('the gate checks the branch against main')('report', (s) => gate(s.fixture.root, 'main')),
      Then('the gate names the changeset, its commit and the changed path')((s) =>
        Effect.sync(() => {
          expect(s.report.ok).toBe(false)
          expect(s.report.text).toContain('drops releases')
          expect(s.report.text).toContain('.changeset/planted-owed.md')
          expect(s.report.text).toContain(s.fixture.added)
          expect(s.report.text).toContain('packages/toolchain/tsdown-config/src/quiet-build.js')
        })
      ),
    ),
  )

  scenario(
    'A revert whose release tag is missing is refused',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('a branch with no tag for the package version')('root', () => revertRepository({ tag: false })),
      When('the gate checks the branch against main')('report', (s) => gate(s.root, 'main')),
      Then('the gate names the missing tag and refuses')(
        refuses('drops releases', 'tag @t/a@v1.0.0 is missing or unreachable'),
      ),
    ),
  )

  scenario(
    'A downgraded surviving intent is refused',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('a branch that edits a merge-base intent down to none')(
        'root',
        () =>
          revertRepository({
            mainFiles: [
              ['packages/a/index.js', 'export const a = 2\n'],
              ['.changeset/survive.md', intent({ '@t/a': 'major' })],
            ],
            branchFiles: [
              ['packages/a/index.js', 'export const a = 1\n'],
              ['.changeset/survive.md', intent({ '@t/a': 'none' })],
            ],
            remove: [],
          }),
      ),
      When('the gate checks the branch against main')('report', (s) => gate(s.root, 'main')),
      Then('the gate names the surviving intent and refuses')(
        refuses('drops releases', 'changeset .changeset/survive.md survives and owes @t/a major'),
      ),
    ),
  )

  scenario(
    'A revert of a prerelease version is refused',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('a branch whose package is a prerelease')(
        'root',
        () =>
          revertRepository({
            baseFiles: [
              ...REVERT_BASE_FILES,
              ['packages/a/package.json', member('@t/a', '1.0.0-beta.0', { dependencies: { left: '^1.0.0' } })],
            ],
            tagName: '@t/a@v1.0.0-beta.0',
          }),
      ),
      When('the gate checks the branch against main')('report', (s) => gate(s.root, 'main')),
      Then('the gate names the prerelease and refuses')(
        refuses('drops releases', 'current version 1.0.0-beta.0 is a prerelease'),
      ),
    ),
  )

  scenario(
    'A changeset for a deleted package passes and lists the deleted package',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('a branch that deletes package b and its changeset')(
        'root',
        () =>
          Effect.gen(function*() {
            const root = yield* repository([['.changeset/drop-b.md', intent({ '@t/b': 'major' })]])
            return yield* topicBranchRemoving(root, [], [
              'packages/b/package.json',
              'packages/b/index.js',
              '.changeset/drop-b.md',
            ])
          }),
      ),
      When('the gate checks the branch against main')('report', (s) => gate(s.root, 'main')),
      Then('the gate passes and names the deleted package')(
        passes('1 package(s) deleted, nothing left to release — @t/b'),
      ),
    ),
  )

  scenario(
    'A dropped changeset naming a deleted and a living package still owes the living one',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('a branch that deletes package b and a changeset naming a and b')(
        'root',
        () =>
          Effect.gen(function*() {
            const root = yield* repository([
              ['.changeset/drop-ab.md', intent({ '@t/a': 'patch', '@t/b': 'major' })],
            ])
            return yield* topicBranchRemoving(root, [], [
              'packages/b/package.json',
              'packages/b/index.js',
              '.changeset/drop-ab.md',
            ])
          }),
      ),
      When('the gate checks the branch against main')('report', (s) => gate(s.root, 'main')),
      Then('the gate refuses naming only the living package')((s) =>
        Effect.sync(() => {
          expect(s.report.ok).toBe(false)
          expect(s.report.text).toContain('drops releases')
          expect(s.report.text).toContain('@t/a: patch owed')
          expect(s.report.text).not.toContain('@t/b')
        })
      ),
    ),
  )

  scenario(
    'Deleting another package does not excuse a dropped living package',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('a branch that deletes package b and drops changesets for a and b')(
        'root',
        () =>
          Effect.gen(function*() {
            const root = yield* repository([
              ['.changeset/drop-b.md', intent({ '@t/b': 'major' })],
              ['.changeset/drop-a.md', intent({ '@t/a': 'minor' })],
            ])
            return yield* topicBranchRemoving(root, [], [
              'packages/b/package.json',
              'packages/b/index.js',
              '.changeset/drop-b.md',
              '.changeset/drop-a.md',
            ])
          }),
      ),
      When('the gate checks the branch against main')('report', (s) => gate(s.root, 'main')),
      Then('the gate refuses naming only the living package')((s) =>
        Effect.sync(() => {
          expect(s.report.ok).toBe(false)
          expect(s.report.text).toContain('drops releases')
          expect(s.report.text).toContain('@t/a: minor owed')
          expect(s.report.text).not.toContain('@t/b')
        })
      ),
    ),
  )

  scenario(
    'A live changeset naming a deleted package stays refused',
    { scenarioLayer: NodeServices.layer },
    Gherkin.Do.pipe(
      Given('a branch that deletes package b and adds a live changeset naming it')(
        'root',
        () =>
          Effect.gen(function*() {
            const root = yield* repository([['.changeset/drop-b.md', intent({ '@t/b': 'major' })]])
            return yield* topicBranchRemoving(
              root,
              [['.changeset/live-b.md', intent({ '@t/b': 'none' })]],
              ['packages/b/package.json', 'packages/b/index.js', '.changeset/drop-b.md'],
            )
          }),
      ),
      When('the gate checks the branch against main')('report', (s) => gate(s.root, 'main')),
      Then('the gate refuses the non-member package')(
        refuses('names non-member package "@t/b"'),
      ),
    ),
  )
})
