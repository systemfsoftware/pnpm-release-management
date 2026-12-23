import { runProcess } from '@systemfsoftware/process-adapter'
import { PackageVersion, PnpmFailed, PnpmPort, type RepoRoot } from '@systemfsoftware/release-language'
import { Effect, FileSystem, Layer, Path } from 'effect'
import * as S from 'effect/Schema'
import { ChildProcessSpawner } from 'effect/unstable/process/ChildProcessSpawner'

const VERSION_ARGS = ['--version']
const APPLY_ARGS = ['version', '-r', '--no-git-checks']
const BETA_LANE_ARGS = ['lane', 'beta', '--filter', '*']
const WORKSPACE_FILE = 'pnpm-workspace.yaml'

export const PnpmPortLive = (
  root: RepoRoot,
): Layer.Layer<PnpmPort, never, ChildProcessSpawner | FileSystem.FileSystem | Path.Path> =>
  Layer.effect(
    PnpmPort,
    Effect.gen(function*() {
      const spawner = yield* ChildProcessSpawner
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const workspaceFile = path.join(root, WORKSPACE_FILE)

      const pnpm = (args: ReadonlyArray<string>): Effect.Effect<string, PnpmFailed> => {
        const command = `pnpm ${args.join(' ')}`
        const failed = (reason: string): PnpmFailed => PnpmFailed.make({ command, reason })
        return runProcess({ program: 'pnpm', args, cwd: root, stdio: 'captured' }).pipe(
          Effect.provideService(ChildProcessSpawner, spawner),
          Effect.mapError((fault) => failed(`failed to start: ${fault.reason}`)),
          Effect.flatMap(({ code, stdout, stderr }) => {
            if (code !== 0) return Effect.fail(failed(`exit ${code}: ${`${stderr}${stdout}`.trim()}`))
            return Effect.succeed(stdout)
          }),
        )
      }

      const unread = (reason: string): PnpmFailed => PnpmFailed.make({ command: 'pnpm lane beta', reason })

      const inTemporaryBetaLane = <A>(step: Effect.Effect<A, PnpmFailed>): Effect.Effect<A, PnpmFailed> =>
        Effect.acquireUseRelease(
          fs.readFile(workspaceFile).pipe(Effect.mapError((fault) => unread(fault.message))),
          () => Effect.andThen(pnpm(BETA_LANE_ARGS), step),
          (original) => Effect.orDie(fs.writeFile(workspaceFile, original)),
        )

      return {
        version: () =>
          Effect.flatMap(pnpm(VERSION_ARGS), (stdout) =>
            S.decodeUnknownEffect(PackageVersion)(stdout.trim()).pipe(
              Effect.mapError(() =>
                PnpmFailed.make({ command: 'pnpm --version', reason: `printed ${JSON.stringify(stdout)}` })
              ),
            )),
        applyIntents: (channel) => {
          const apply = Effect.asVoid(pnpm(APPLY_ARGS))
          if (channel === 'beta') return inTemporaryBetaLane(apply)
          return apply
        },
      }
    }),
  )
