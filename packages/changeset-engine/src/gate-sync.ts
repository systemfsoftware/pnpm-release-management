import { Cell, Wire } from '@systemfsoftware/effect-cell-types'
import { compareVersions, latestTrailerOf, ledgerUnionOf } from '@systemfsoftware/github-release-engine'
import {
  type AutoMerge,
  ChangeEvidencePort,
  type ChangeEvidenceRefusal,
  type CommitSha,
  GitRef,
  ledgerPathOf,
  type RangeCommit,
  RelativePath,
  RepoRoot,
  RootPackage,
} from '@systemfsoftware/release-language'
import { Effect } from 'effect'
import * as Arr from 'effect/Array'
import * as Match from 'effect/Match'
import * as Result from 'effect/Result'
import * as S from 'effect/Schema'
import type { GateReport } from './gate-changes.js'
import { gateSync, SyncCommand, type SyncedFile } from './gate-sync.workflow.js'

const SyncRequest = Wire.wire({
  root: Wire.mint(RepoRoot),
  ref: Wire.mint(GitRef),
  base: Wire.mint(GitRef),
  changesetDir: Wire.mint(RelativePath),
})

type SyncRequestInput = S.Schema.Type<typeof SyncRequest>

type Port = typeof ChangeEvidencePort.Service

const onBase = (port: Port, request: SyncRequestInput, commit: CommitSha) =>
  Effect.map(port.mergeBase(request.root, commit, `origin/${request.base}`), (fork) => fork === commit)

const newestMergedBaseCommit = (port: Port, request: SyncRequestInput, commits: ReadonlyArray<RangeCommit>) =>
  Effect.gen(function*() {
    let newest: CommitSha | undefined
    for (const commit of commits) {
      const [first, second] = commit.parents
      if (first === undefined || second === undefined) continue
      if ((yield* onBase(port, request, first)) || !(yield* onBase(port, request, second))) continue
      if (newest === undefined || (yield* port.mergeBase(request.root, newest, second)) === newest) newest = second
    }
    return newest
  })

interface Sides {
  readonly ancestor: CommitSha
  readonly beta: CommitSha
  readonly base: CommitSha
  readonly head: CommitSha
  readonly automerge: AutoMerge
}

const splitPath = (path: string): { readonly dir: string; readonly name: string } => {
  const slash = path.lastIndexOf('/')
  return { dir: path.slice(0, Math.max(slash, 0)), name: path.slice(slash + 1) }
}

const manifestIn = (dir: string): RelativePath => {
  if (dir === '') return RelativePath.make('package.json')
  return RelativePath.make(`${dir}/package.json`)
}

const roleOf = (request: SyncRequestInput, path: RelativePath): SyncedFile['role'] => {
  if (path === ledgerPathOf(request.changesetDir)) return 'ledger'
  const { name } = splitPath(path)
  if (name === 'package.json') return 'manifest'
  if (name === 'CHANGELOG.md') return 'changelog'
  return 'file'
}

const versionAt = (port: Port, root: RepoRoot, commit: CommitSha, dir: string) =>
  Effect.map(
    port.fileAt(root, commit, manifestIn(dir)),
    (text) => Result.getOrUndefined(S.decodeUnknownResult(RootPackage)(text))?.version,
  )

const betaHigherAt = (
  port: Port,
  root: RepoRoot,
  sides: Sides,
  file: { readonly role: SyncedFile['role']; readonly dir: string },
) =>
  Effect.gen(function*() {
    if (file.role !== 'manifest' && file.role !== 'changelog') return false
    const beta = yield* versionAt(port, root, sides.beta, file.dir)
    if (beta === undefined) return false
    const base = yield* versionAt(port, root, sides.base, file.dir)
    return base === undefined || compareVersions(beta, base) > 0
  })

const unionFor = (role: SyncedFile['role'], base: string | undefined, beta: string | undefined) => {
  if (role !== 'ledger') return undefined
  return ledgerUnionOf(base, beta)
}

const fileOf = (port: Port, request: SyncRequestInput, sides: Sides, path: RelativePath) =>
  Effect.gen(function*() {
    const at = (commit: CommitSha) => port.fileAt(request.root, commit, path)
    const role = roleOf(request, path)
    const beta = yield* at(sides.beta)
    const base = yield* at(sides.base)
    return {
      path,
      role,
      ancestor: yield* at(sides.ancestor),
      beta,
      base,
      head: yield* at(sides.head),
      automerged: yield* at(sides.automerge.tree),
      conflicted: sides.automerge.conflicted.includes(path),
      betaHigher: yield* betaHigherAt(port, request.root, sides, { role, dir: splitPath(path).dir }),
      ledgerUnion: unionFor(role, base, beta),
    } satisfies SyncedFile
  })

const read = (
  request: SyncRequestInput,
): Effect.Effect<SyncCommand, ChangeEvidenceRefusal, ChangeEvidencePort> =>
  Effect.gen(function*() {
    const port = yield* ChangeEvidencePort
    const range = yield* port.range(request.root, request.ref)
    const marked = latestTrailerOf(yield* port.messagesNewestFirst(request.root, range))?.kind === 'Synced'
    if (!marked) return SyncCommand.make({ files: [] })
    const merged = yield* newestMergedBaseCommit(port, request, yield* port.commits(request.root, range))
    if (merged === undefined) return SyncCommand.make({ files: [] })
    const sides: Sides = {
      ancestor: yield* port.mergeBase(request.root, range.mergeBase, merged),
      beta: range.mergeBase,
      base: merged,
      head: range.head,
      automerge: yield* port.autoMerge(request.root, range.mergeBase, merged),
    }
    const changed = [
      ...(yield* port.changes(request.root, sides.ancestor, sides.beta)),
      ...(yield* port.changes(request.root, sides.ancestor, sides.base)),
      ...(yield* port.changes(request.root, sides.beta, sides.head)),
    ]
    const paths = Arr.dedupe(changed.map((change) => change.path)).sort()
    const files = yield* Effect.forEach(paths, (path) => fileOf(port, request, sides, path))
    return SyncCommand.make({ merged, files })
  })

export const gateSyncCell: Cell.Cell<
  SyncRequestInput,
  GateReport | undefined,
  ChangeEvidenceRefusal,
  ChangeEvidencePort
> = Cell.layer({
  read,
  decide: gateSync,
  write: (outcome) =>
    Effect.succeed(
      Result.match(outcome, {
        onFailure: (diverged): GateReport => ({
          ok: false,
          text: [
            `changeset gate: this sync changes these paths in a way merging ${diverged.merged} does not:`,
            ...diverged.paths.map((path) => `  ${path}`),
            'Redo it with `github-release-management beta sync`, or move other edits into their own pull request.',
          ].join('\n'),
        }),
        onSuccess: (decision) =>
          Match.value(decision).pipe(
            Match.tag('NotSync', () => undefined),
            Match.tag('SyncHeld', (kept): GateReport => ({
              ok: true,
              text: `changeset gate: a sync of the base branch at ${kept.merged}; ` +
                `${kept.paths} path(s) hold what the merge and the higher versions give`,
            })),
            Match.exhaustive,
          ),
      }),
    ),
})
