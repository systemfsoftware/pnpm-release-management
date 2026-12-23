import { NodeServices } from '@effect/platform-node'
import { BetaGitFailed, BranchPort } from '@systemfsoftware/release-language'
import type { RelativePath } from '@systemfsoftware/release-language'
import { Effect, FileSystem, Layer, Result } from 'effect'
import * as Stream from 'effect/Stream'
import { ChildProcess, ChildProcessSpawner } from 'effect/unstable/process'

const lines = (text: string): ReadonlyArray<string> => text.split('\n').filter((line) => line.length > 0)

const makeBranchPort = (
  spawner: ChildProcessSpawner.ChildProcessSpawner['Service'],
  fs: FileSystem.FileSystem,
): BranchPort => {
  const attempt = (args: ReadonlyArray<string>): Effect.Effect<Result.Result<string, string>> =>
    Effect.scoped(Effect.gen(function*() {
      const handle = yield* spawner.spawn(ChildProcess.make('git', args))
      const [stdout, stderr] = yield* Effect.all(
        [
          Stream.mkString(Stream.decodeText(handle.stdout)),
          Stream.mkString(Stream.decodeText(handle.stderr)),
        ],
        { concurrency: 'unbounded' },
      )
      const exitCode = yield* handle.exitCode
      if (exitCode === 0) return Result.succeed(stdout)
      return Result.fail(`${stderr}${stdout}`)
    })).pipe(Effect.catch((error) => Effect.succeed(Result.fail(error.message))))

  const failed = (args: ReadonlyArray<string>, stderr: string) =>
    BetaGitFailed.make({ command: `git ${args.join(' ')}`, stderr: stderr.trim() })

  const git = (args: ReadonlyArray<string>): Effect.Effect<string, BetaGitFailed> =>
    Effect.flatMap(attempt(args), (outcome) => {
      if (Result.isFailure(outcome)) return Effect.fail(failed(args, outcome.failure))
      return Effect.succeed(outcome.success)
    })

  const trimmed = (args: ReadonlyArray<string>) => Effect.map(git(args), (text) => text.trim())
  const run = (args: ReadonlyArray<string>) => Effect.asVoid(git(args))

  const fileAt = (rev: string, path: RelativePath) =>
    Effect.gen(function*() {
      const listed = yield* git(['--literal-pathspecs', 'ls-tree', '--name-only', rev, '--', path])
      if (listed.trim() === '') return undefined
      return yield* git(['show', `${rev}:./${path}`])
    })

  return {
    currentBranch: () => trimmed(['rev-parse', '--abbrev-ref', 'HEAD']),
    dirtyPaths: () => Effect.map(git(['status', '--porcelain']), (text) => lines(text).map((line) => line.slice(3))),
    mergeUnfinished: () => Effect.map(attempt(['rev-parse', '--verify', '--quiet', 'MERGE_HEAD']), Result.isSuccess),
    fetch: (remote, branch) =>
      run(['fetch', '--no-tags', remote, `+refs/heads/${branch}:refs/remotes/${remote}/${branch}`]),
    mergeBase: (left, right) => trimmed(['merge-base', left, right]),
    revision: (rev) => trimmed(['rev-parse', '--verify', `${rev}^{commit}`]),
    fileAt,
    restoreFile: (rev, path) =>
      Effect.gen(function*() {
        const content = yield* fileAt(rev, path)
        if (content === undefined) return yield* run(['rm', '--quiet', '--force', '--ignore-unmatch', '--', path])
        return yield* run(['--literal-pathspecs', 'checkout', rev, '--', path])
      }),
    writeFile: (path, text) =>
      fs.writeFileString(path, text).pipe(
        Effect.mapError((error) => failed(['add', '--', path], error.message)),
      ),
    firstParentMessagesNewestFirst: (since) =>
      Effect.map(
        git(['log', '--first-parent', '-z', '--format=%B', `${since}..HEAD`]),
        (text) => text.split('\0').filter((message) => message.trim().length > 0),
      ),
    startBranch: (branch) => run(['checkout', '-B', branch]),
    switchTo: (branch) => run(['checkout', branch]),
    commitAll: (message) => Effect.andThen(run(['add', '--all']), run(['commit', '--allow-empty', '-m', message])),
    mergeReturningConflicts: (rev, message) =>
      Effect.gen(function*() {
        const args = ['merge', '--no-ff', '-m', message, rev]
        const outcome = yield* attempt(args)
        if (Result.isSuccess(outcome)) return []
        const conflicts = lines(yield* git(['diff', '--name-only', '--diff-filter=U']))
        if (conflicts.length === 0) return yield* Effect.fail(failed(args, outcome.failure))
        return conflicts
      }),
    squashOnto: (parent, message) =>
      Effect.gen(function*() {
        const commit = yield* trimmed(['commit-tree', 'HEAD^{tree}', '-p', parent, '-m', message])
        yield* run(['reset', '--hard', commit])
      }),
    pushBranch: (remote, branch) => run(['push', '--force', remote, `HEAD:refs/heads/${branch}`]),
  }
}

export const BranchLive: Layer.Layer<BranchPort> = Layer.effect(
  BranchPort,
  Effect.gen(function*() {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const fs = yield* FileSystem.FileSystem
    return makeBranchPort(spawner, fs)
  }),
).pipe(Layer.provide(NodeServices.layer))
