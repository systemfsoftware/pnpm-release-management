import { Workflow } from '@systemfsoftware/effect-cell-types'
import { DecisionTypeId, type GateSyncDiverged, RelativePath } from '@systemfsoftware/release-language'
import { Equal } from 'effect'
import * as Arr from 'effect/Array'
import * as Match from 'effect/Match'
import * as Predicate from 'effect/Predicate'
import * as Record from 'effect/Record'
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
  automerged: S.optional(S.String),
  conflicted: S.Boolean,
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

const fileHeld = (file: SyncedFile): boolean => file.conflicted || file.head === file.automerged

const higherSide = <A>(file: SyncedFile, beta: A, base: A): A => {
  if (file.betaHigher) return beta
  return base
}

const fieldsOf = (text: string | undefined): Record<string, unknown> | undefined =>
  Result.getOrUndefined(S.decodeUnknownResult(Manifest)(text))

type Fields = Readonly<Record<string, unknown>>

interface Sides {
  readonly ancestor: unknown
  readonly beta: unknown
  readonly base: unknown
  readonly head: unknown
}

const fieldIn = (value: unknown, key: string): unknown => {
  if (Predicate.isObject(value)) return value[key]
  return undefined
}

const bothChangedHeld = ({ ancestor, beta, base, head }: Sides): boolean => {
  if (Predicate.isObject(beta) && Predicate.isObject(base) && Predicate.isObject(head)) {
    return Object.keys({ ...beta, ...base, ...head }).every((key) =>
      valueHeld({
        ancestor: fieldIn(ancestor, key),
        beta: beta[key],
        base: base[key],
        head: head[key],
      })
    )
  }
  return Equal.equals(head, beta) || Equal.equals(head, base)
}

const valueHeld = (sides: Sides): boolean => {
  if (Equal.equals(sides.beta, sides.ancestor)) return Equal.equals(sides.head, sides.base)
  if (Equal.equals(sides.base, sides.ancestor) || Equal.equals(sides.base, sides.beta)) {
    return Equal.equals(sides.head, sides.beta)
  }
  return bothChangedHeld(sides)
}

const withoutVersion = (fields: Fields): Fields => Record.remove(fields, 'version')

const manifestHeld = (file: SyncedFile): boolean => {
  const head = fieldsOf(file.head)
  if (head === undefined) return fileHeld(file)
  const beta = fieldsOf(file.beta) ?? {}
  const base = fieldsOf(file.base) ?? {}
  if (!Equal.equals(head['version'], higherSide(file, beta, base)['version'])) return false
  return valueHeld({
    ancestor: withoutVersion(fieldsOf(file.ancestor) ?? {}),
    beta: withoutVersion(beta),
    base: withoutVersion(base),
    head: withoutVersion(head),
  })
}

const held = (file: SyncedFile): boolean =>
  Match.value(file.role).pipe(
    Match.when('manifest', () => manifestHeld(file)),
    Match.when('changelog', () => file.head === higherSide(file, file.beta, file.base)),
    Match.when('ledger', () => file.head === file.ledgerUnion),
    Match.when('file', () => fileHeld(file)),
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
