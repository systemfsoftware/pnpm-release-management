import { Workflow } from '@systemfsoftware/effect-cell-types'
import { DecisionTypeId, type GateSyncDiverged, RelativePath } from '@systemfsoftware/release-language'
import { Equal } from 'effect'
import * as Arr from 'effect/Array'
import * as Match from 'effect/Match'
import * as Result from 'effect/Result'
import * as S from 'effect/Schema'

const Manifest = S.fromJsonString(S.Record(S.String, S.Unknown))

export const SyncedFile = S.Struct({
  path: RelativePath,
  role: S.Literals(['manifest', 'changelog', 'ledger', 'file']),
  ancestor: S.optional(S.String),
  beta: S.optional(S.String),
  base: S.optional(S.String),
  head: S.optional(S.String),
  betaHigher: S.Boolean,
  ledgerUnion: S.optional(S.String),
})
export type SyncedFile = S.Schema.Type<typeof SyncedFile>

export class SyncCommand extends S.TaggedClass<SyncCommand>()('SyncCommand', {
  merged: S.optional(S.String),
  files: S.Array(SyncedFile),
}) {}

export class NotSync extends S.TaggedClass<NotSync>()('NotSync', {}) {
  readonly [DecisionTypeId] = DecisionTypeId
}

export class SyncHeld extends S.TaggedClass<SyncHeld>()('SyncHeld', { merged: S.String, paths: S.Number }) {
  readonly [DecisionTypeId] = DecisionTypeId
}

const keepsOneSidedChange = (file: SyncedFile): boolean => {
  if (file.beta === file.ancestor) return file.head === file.base
  if (file.base === file.ancestor || file.base === file.beta) return file.head === file.beta
  return true
}

const higherSide = <A>(file: SyncedFile, beta: A, base: A): A => {
  if (file.betaHigher) return beta
  return base
}

const fieldsOf = (text: string | undefined): Record<string, unknown> | undefined =>
  Result.getOrUndefined(S.decodeUnknownResult(Manifest)(text))

type Sides = Readonly<Record<'ancestor' | 'beta' | 'base' | 'head', Record<string, unknown>>>

const fieldHeld = (key: string, sides: Sides): boolean => {
  const [ancestor, beta, base, head] = [sides.ancestor[key], sides.beta[key], sides.base[key], sides.head[key]]
  if (Equal.equals(beta, ancestor)) return Equal.equals(head, base)
  if (Equal.equals(base, ancestor) || Equal.equals(base, beta)) return Equal.equals(head, beta)
  return true
}

const manifestHeld = (file: SyncedFile): boolean => {
  const [beta, base, head] = [fieldsOf(file.beta), fieldsOf(file.base), fieldsOf(file.head)]
  if (beta === undefined || base === undefined || head === undefined) return keepsOneSidedChange(file)
  const sides = { ancestor: fieldsOf(file.ancestor) ?? {}, beta, base, head }
  if (!Equal.equals(head['version'], higherSide(file, beta, base)['version'])) return false
  const keys = Object.keys({ ...sides.ancestor, ...beta, ...base, ...head })
  return keys.filter((key) => key !== 'version').every((key) => fieldHeld(key, sides))
}

const held = (file: SyncedFile): boolean =>
  Match.value(file.role).pipe(
    Match.when('manifest', () => manifestHeld(file)),
    Match.when('changelog', () => file.head === higherSide(file, file.beta, file.base)),
    Match.when('ledger', () => file.head === file.ledgerUnion),
    Match.when('file', () => keepsOneSidedChange(file)),
    Match.exhaustive,
  )

type Verdict = Result.Result<NotSync | SyncHeld, GateSyncDiverged>

const verdictOnMerge = (merged: string, files: ReadonlyArray<SyncedFile>): Verdict =>
  Arr.match(files.filter((file) => !held(file)).map((file) => file.path), {
    onEmpty: (): Verdict => Result.succeed(SyncHeld.make({ merged, paths: files.length })),
    onNonEmpty: (paths): Verdict => Result.fail({ _tag: 'GateSyncDiverged', merged, paths }),
  })

export const gateSync = Workflow.make(SyncCommand, (command): Verdict => {
  if (command.merged === undefined) return Result.succeed(NotSync.make({}))
  return verdictOnMerge(command.merged, command.files)
})
