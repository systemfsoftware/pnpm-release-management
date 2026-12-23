import { Cell } from '@systemfsoftware/effect-cell-types'
import {
  Count,
  type MemberRefusal,
  PackageVersion,
  SurfaceStore,
  type VersionRefusal,
  WorkspaceStore,
} from '@systemfsoftware/release-language'
import { Effect } from 'effect'
import * as Match from 'effect/Match'
import * as Result from 'effect/Result'
import * as S from 'effect/Schema'
import { checkPnpmSurfaces, type PackageCheck, type PnpmSurfaceRefused } from './check-pnpm-surfaces.workflow.js'
import { releasable } from './pnpm-bump.js'
import { type SyncDecision, type SyncRefusal, syncSurfaces } from './sync-surfaces.workflow.js'
import { PnpmSurfaceCommand, SyncCommand, type SyncInput } from './sync.schema.js'

const pinnedOf = (
  given: string | undefined,
): Result.Result<PackageVersion | undefined, S.SchemaError> => {
  if (given === undefined) return Result.succeed(undefined)
  return S.decodeUnknownResult(PackageVersion)(given)
}

const read = (
  request: SyncInput,
): Effect.Effect<SyncCommand, VersionRefusal | S.SchemaError, SurfaceStore> =>
  Effect.gen(function*() {
    const surfaces = yield* SurfaceStore
    const expected = yield* surfaces.readSurface(request.manifest.file, request.manifest.surface)
    const pinned = yield* Effect.fromResult(pinnedOf(request.version))
    const entries = yield* Effect.forEach(request.surfaces, (surface) =>
      Effect.map(
        surfaces.readSurface(surface.file, surface.surface),
        (found) => ({ file: surface.file, surface: surface.surface, found }),
      ))
    return SyncCommand.make({
      strategy: request.strategy,
      action: request.action,
      pinned,
      expected,
      manifest: request.manifest,
      entries: [...entries],
      count: Count.make(request.surfaces.length),
    })
  })

const write = (
  output: Result.Result<SyncDecision, SyncRefusal>,
  command: SyncCommand,
): Effect.Effect<SyncDecision, SyncRefusal | VersionRefusal, SurfaceStore> => {
  if (Result.isFailure(output)) return Effect.fail(output.failure)
  return Match.value(output.success).pipe(
    Match.tag('SyncAligned', (aligned) => Effect.succeed(aligned)),
    Match.tag('SyncRealigned', (realigned) =>
      Effect.gen(function*() {
        const surfaces = yield* SurfaceStore
        yield* surfaces.writeSurface(
          command.manifest.file,
          command.manifest.surface,
          realigned.version,
        )
        yield* Effect.forEach(
          command.entries,
          (entry) => surfaces.writeSurface(entry.file, entry.surface, realigned.version),
          { discard: true },
        )
        return realigned
      })),
    Match.exhaustive,
  )
}

const readPackages = (request: SyncInput) =>
  Effect.gen(function*() {
    const surfaces = yield* SurfaceStore
    const members = yield* releasable
    const entries = yield* Effect.forEach(request.surfaces, (surface) =>
      Effect.map(
        surfaces.readSurface(surface.file, surface.surface),
        (found) => ({ file: surface.file, surface: surface.surface, found }),
      ))
    return PnpmSurfaceCommand.make({
      entries: [...entries],
      members: members.map((member) => ({ name: member.name, version: member.manifest.version })),
      count: Count.make(request.surfaces.length),
    })
  })

export const pnpmSurfaceCheckCell: Cell.Cell<
  SyncInput,
  PackageCheck,
  MemberRefusal | VersionRefusal | S.SchemaError | PnpmSurfaceRefused,
  SurfaceStore | WorkspaceStore
> = Cell.layer({
  read: readPackages,
  decide: checkPnpmSurfaces,
  write: (output) => Effect.fromResult(output),
})

export const syncCell: Cell.Cell<
  SyncInput,
  SyncDecision,
  VersionRefusal | S.SchemaError | SyncRefusal,
  SurfaceStore
> = Cell.layer({
  read,
  decide: syncSurfaces,
  write,
})
