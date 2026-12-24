import { Cell } from '@systemfsoftware/effect-cell-types'
import {
  Count,
  type MemberRefusal,
  SurfaceStore,
  type VersionRefusal,
  WorkspaceStore,
} from '@systemfsoftware/release-language'
import { Effect } from 'effect'
import type * as S from 'effect/Schema'
import { checkPnpmSurfaces, type PackageCheck, type PnpmSurfaceRefused } from './check-pnpm-surfaces.workflow.js'
import { releasable } from './pnpm-bump.js'
import { PnpmSurfaceCommand, type SyncInput } from './sync.schema.js'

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
