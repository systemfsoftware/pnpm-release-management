import { NodeServices } from '@effect/platform-node'
import { Effect } from 'effect'
import { ChildProcess } from 'effect/unstable/process'
import { getContainerRuntimeClient } from 'testcontainers'
import { IMAGE } from './harness.js'

const repoRoot = decodeURIComponent(new URL('..', import.meta.url).pathname)

const inspectImage = async (name: string): Promise<{ readonly id: string; readonly tagged: boolean } | undefined> => {
  const { container } = await getContainerRuntimeClient()
  return container.dockerode.getImage(name).inspect()
    .then((image) => ({ id: image.Id, tagged: image.RepoTags.length > 0 }))
    .catch(() => undefined)
}

// The same buildx build as the e2e workflow's cache step, so its layers are reused and a failed step prints its error.
const built = Effect.scoped(Effect.gen(function*() {
  const build = yield* ChildProcess.make(
    'docker',
    ['buildx', 'build', '--load', '-t', IMAGE, '-f', 'e2e/Dockerfile', '.'],
    { cwd: repoRoot, stdin: 'ignore', stdout: 'inherit', stderr: 'inherit' },
  )
  const code = yield* build.exitCode
  if (code !== 0) return yield* Effect.die(new Error(`docker buildx build exited ${code}`))
}))

// Runs once, before any test file starts, so no file can replace the image another is about to start. A rebuild moves
// the tag and leaves the image it replaced on disk, untagged. An image someone tagged under another name stays, and
// Docker refuses to remove one that a kept container still uses.
export const setup = async (): Promise<void> => {
  const before = await inspectImage(IMAGE)
  await Effect.runPromise(built.pipe(Effect.provide(NodeServices.layer)))
  if (before === undefined) return
  const replaced = await inspectImage(before.id)
  if (replaced === undefined || replaced.tagged) return
  const { container } = await getContainerRuntimeClient()
  await container.dockerode.getImage(replaced.id).remove().catch(() => undefined)
}
