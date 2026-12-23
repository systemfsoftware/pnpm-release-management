import { RepoRoot } from '@systemfsoftware/release-language'
import { Effect } from 'effect'
import { FileSystem } from 'effect/FileSystem'
import { Path } from 'effect/Path'
import * as Stream from 'effect/Stream'
import { ChildProcess } from 'effect/unstable/process'
import { vi } from 'vitest'
import { OWNER, REPO } from './StandInGitHub.js'

export const git = (cwd: string, ...args: ReadonlyArray<string>) =>
  Effect.scoped(
    Effect.gen(function*() {
      const handle = yield* ChildProcess.make('git', args, { cwd })
      const [stdout, code] = yield* Effect.all([
        Stream.mkString(Stream.decodeText(handle.stdout)),
        handle.exitCode,
      ], { concurrency: 'unbounded' })
      if (code !== 0) return yield* Effect.die(new Error(`git ${args.join(' ')} exited ${code}`))
      return stdout.trim()
    }),
  )

export type Files = ReadonlyArray<readonly [string, string]>

export const writeFiles = (root: string, files: Files) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem
    const path = yield* Path
    for (const [file, text] of files) {
      yield* fs.makeDirectory(path.dirname(path.join(root, file)), { recursive: true })
      yield* fs.writeFileString(path.join(root, file), text)
    }
  })

/** One commit of `files` on main, with a bare repository beside the clone to be its origin. */
export const committedRepo = (files: Files, origin?: string) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem
    const path = yield* Path
    const scratch = yield* fs.makeTempDirectory({ prefix: 'release-app-' })
    const root = path.join(scratch, 'work')
    const remote = path.join(scratch, 'origin.git')
    yield* writeFiles(root, files)
    yield* git(scratch, 'init', '-q', '--bare', remote)
    yield* git(root, 'init', '-q', '-b', 'main')
    yield* git(root, 'config', 'commit.gpgsign', 'false')
    yield* git(root, 'remote', 'add', 'origin', origin ?? remote)
    if (origin !== undefined) yield* git(root, 'config', `url.${remote}.pushInsteadOf`, origin)
    yield* git(root, 'add', '-A')
    yield* git(root, '-c', 'user.name=seed', '-c', 'user.email=seed@example.invalid', 'commit', '-q', '-m', 'seed')
    return { scratch, root: RepoRoot.make(root), remote }
  })

/** Runs `effect` in the clone, as a workflow step does: its directory and repository name. */
export const insideRepo = <A, E, R>(root: string, effect: Effect.Effect<A, E, R>) =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      const previous = process.cwd()
      process.chdir(root)
      vi.stubEnv('GITHUB_REPOSITORY', `${OWNER}/${REPO}`)
      return previous
    }),
    () => effect,
    (previous) =>
      Effect.sync(() => {
        vi.unstubAllEnvs()
        process.chdir(previous)
      }),
  )
