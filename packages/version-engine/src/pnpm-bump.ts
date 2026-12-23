import { Cell } from '@systemfsoftware/effect-cell-types'
import {
  ChangesetStore,
  Count,
  GitPort,
  type Member,
  memberChangelogPathOf,
  PnpmPort,
  RelativePath,
  RemoteName,
  RootPackage,
  SurfaceStore,
  tagOf,
  WorkspaceStore,
} from '@systemfsoftware/release-language'
import { Effect } from 'effect'
import * as Match from 'effect/Match'
import * as Result from 'effect/Result'
import * as S from 'effect/Schema'
import { admitPnpm, type PnpmAdmission, type PnpmRefused } from './admit-pnpm.workflow.js'
import { pnpmRecordCell } from './bump.js'
import { BumpCommand } from './bump.schema.js'
import { PnpmAdmitCommand, type PnpmBumpInput } from './pnpm.schema.js'

const ROOT_DIR = RelativePath.make('.')
const ROOT_MANIFEST = RelativePath.make('package.json')

// A workspace's member listing leaves out the root, which pnpm still versions when a changeset names it.
export const releasable = Effect.gen(function*() {
  const workspace = yield* WorkspaceStore
  const members = yield* workspace.listMembers()
  if (members.some((member) => member.dir === ROOT_DIR)) return members
  const file = yield* workspace.readFileFromRoot(ROOT_MANIFEST)
  const root = yield* S.decodeUnknownEffect(RootPackage)(file.text)
  if (root.name === undefined || root.version === undefined) return members
  const member: Member = {
    name: root.name,
    dir: ROOT_DIR,
    manifest: { name: root.name, version: root.version, private: root.private },
    publishable: root.private !== true,
  }
  return [...members, member]
})

const readAdmission = (request: PnpmBumpInput) =>
  Effect.gen(function*() {
    const pnpm = yield* PnpmPort
    const workspace = yield* WorkspaceStore
    const surfaces = yield* SurfaceStore
    const changesets = yield* ChangesetStore
    const pnpmVersion = yield* pnpm.version()
    const changelogStorage = yield* workspace.changelogStorage()
    const members = yield* releasable
    const paths = yield* changesets.listIntents()
    const intents = yield* Effect.forEach(paths, (path) => changesets.readIntent(path))
    // Read before pnpm writes, so an unreadable surface leaves the tree as it was.
    yield* Effect.forEach(
      request.surfaces,
      (target) => surfaces.readSurface(target.file, target.surface),
      { discard: true },
    )
    return PnpmAdmitCommand.make({
      pnpmVersion,
      channel: request.channel,
      changelogStorage,
      changelogDir: request.changelogDir,
      surfaces: [...request.surfaces],
      members: [...members],
      intents: [...intents],
    })
  })

const takenTagsOf = (moved: ReadonlyArray<Member>) =>
  Effect.gen(function*() {
    if (moved.length === 0) return []
    const git = yield* GitPort
    const remote = yield* git.remoteTags(RemoteName.make('origin'))
    return moved.map((member) => tagOf(member.name, member.manifest.version)).filter((tag) => remote.includes(tag))
  })

const apply = (output: Result.Result<PnpmAdmission, PnpmRefused>, command: PnpmAdmitCommand) =>
  Effect.gen(function*() {
    if (Result.isFailure(output)) return yield* Effect.fail(output.failure)
    yield* Match.value(output.success).pipe(
      Match.tag('PnpmAdmitted', () => Effect.flatMap(PnpmPort, (pnpm) => pnpm.applyIntents(command.channel))),
      Match.tag('PnpmNothingPending', () => Effect.void),
      Match.exhaustive,
    )
    const after = yield* releasable
    const moved = after.filter((member) =>
      command.members.find((before) => before.name === member.name)?.manifest.version !== member.manifest.version
    )
    return BumpCommand.make({
      versioning: {
        strategy: 'pnpm',
        surfaces: [...command.surfaces],
        released: moved.map((member) => ({ name: member.name, newVersion: member.manifest.version })),
        taken: yield* takenTagsOf(moved),
      },
      intents: [...command.intents],
      members: [...after],
      changelogDir: command.changelogDir,
      changelogStorage: command.changelogStorage,
      moved: moved.map((member) => member.name),
      changelogPaths: moved.map((member) => ({
        name: member.name,
        path: memberChangelogPathOf(command.changelogStorage, command.changelogDir, member, member.manifest.version),
      })),
      unknownPackage: undefined,
      malformedPath: undefined,
      intentCount: Count.make(command.intents.length),
    })
  })

const pnpmApplyCell = Cell.layer({ read: readAdmission, decide: admitPnpm, write: apply })

export const pnpmBumpCell = Cell.andThen(pnpmApplyCell, pnpmRecordCell)
