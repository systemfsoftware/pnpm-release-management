import { NodeServices } from '@effect/platform-node'
import { Cell } from '@systemfsoftware/effect-cell-types'
import { GitLive } from '@systemfsoftware/git-adapter'
import { tagCell } from '@systemfsoftware/github-release-engine'
import { FsPath, RelativePath, RepoRoot } from '@systemfsoftware/release-language'
import { CycleStoreLive, WorkspaceStoreLive } from '@systemfsoftware/workspace-adapter'
import { Effect, Layer } from 'effect'
import { FileSystem } from 'effect/FileSystem'
import { Path } from 'effect/Path'
import { git, insideRepo, SEED_IDENTITY, withoutGitIdentity, writeFiles } from './RealGit.js'

export const changelogDir = RelativePath.make('.changeset/changelogs')
export const ALPHA = '@e2e/alpha@v1.0.0'
export const BETA = '@e2e/beta@v2.0.0'

const WORKSPACE = 'packages:\n  - packages/*\n'
export const REPOSITORY_STORAGE = `${WORKSPACE}versioning:\n  changelog:\n    storage: repository\n`

const filesWith = (workspace: string): ReadonlyArray<readonly [string, string]> => [
  ['package.json', `{\n  "name": "@e2e/root",\n  "private": true,\n  "version": "0.0.0"\n}\n`],
  ['pnpm-workspace.yaml', workspace],
  ['packages/alpha/package.json', `{\n  "name": "@e2e/alpha",\n  "version": "1.0.0"\n}\n`],
  ['packages/beta/package.json', `{\n  "name": "@e2e/beta",\n  "version": "2.0.0"\n}\n`],
  ['.changeset/changelogs/.gitkeep', ''],
]

export interface Repo {
  readonly root: RepoRoot
  readonly remote: string
  readonly captured: FsPath
}

// A release commit on main, pushed nowhere yet: both packages owe a tag.
export const releasedRepoWith = (workspace: string) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem
    const path = yield* Path
    const scratch = yield* fs.makeTempDirectory({ prefix: 'release-tag-' })
    const root = path.join(scratch, 'work')
    const remote = path.join(scratch, 'origin.git')
    yield* writeFiles(root, filesWith(workspace))
    yield* git(scratch, 'init', '-q', '--bare', remote)
    yield* git(root, 'init', '-q', '-b', 'main')
    yield* git(root, 'config', 'commit.gpgsign', 'false')
    yield* git(root, 'config', 'tag.gpgsign', 'false')
    yield* git(root, 'remote', 'add', 'origin', remote)
    yield* git(root, 'add', '-A')
    yield* git(root, ...SEED_IDENTITY, 'commit', '-q', '-m', 'chore(release): version packages')
    const repo: Repo = {
      root: RepoRoot.make(root),
      remote,
      captured: FsPath.make(path.join(scratch, 'captured.json')),
    }
    return repo
  })

export const releasedRepo = releasedRepoWith(WORKSPACE)

export const runTag = (
  repo: Repo,
  step: { readonly output?: FsPath; readonly captured?: FsPath; readonly dryRun?: boolean },
) =>
  Effect.gen(function*() {
    const live = Layer.mergeAll(
      WorkspaceStoreLive(repo.root),
      GitLive,
      CycleStoreLive,
    ).pipe(Layer.provide(NodeServices.layer))
    return yield* withoutGitIdentity(insideRepo(
      repo.root,
      Effect.result(Cell.run(Cell.provide(tagCell, live), {
        dryRun: false,
        json: false,
        changelogDir,
        ...step,
      })),
    ))
  })
