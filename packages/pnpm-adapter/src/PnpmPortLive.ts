import { runProcess } from '@systemfsoftware/process-adapter'
import { PackageVersion, PnpmFailed, PnpmPort, type RepoRoot } from '@systemfsoftware/release-language'
import { Effect, Layer } from 'effect'
import * as S from 'effect/Schema'
import { ChildProcessSpawner } from 'effect/unstable/process/ChildProcessSpawner'

const VERSION_ARGS = ['--version']
const APPLY_ARGS = ['version', '-r', '--no-git-checks']

export const PnpmPortLive = (root: RepoRoot): Layer.Layer<PnpmPort, never, ChildProcessSpawner> =>
  Layer.effect(
    PnpmPort,
    Effect.gen(function*() {
      const spawner = yield* ChildProcessSpawner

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

      return {
        version: () =>
          Effect.flatMap(pnpm(VERSION_ARGS), (stdout) =>
            S.decodeUnknownEffect(PackageVersion)(stdout.trim()).pipe(
              Effect.mapError(() =>
                PnpmFailed.make({ command: 'pnpm --version', reason: `printed ${JSON.stringify(stdout)}` })
              ),
            )),
        applyIntents: () => Effect.asVoid(pnpm(APPLY_ARGS)),
      }
    }),
  )
