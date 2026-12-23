import { Workflow } from '@systemfsoftware/effect-cell-types'
import { type BetaRefusal, DecisionTypeId } from '@systemfsoftware/release-language'
import * as Result from 'effect/Result'
import * as S from 'effect/Schema'

export class BetaStart extends S.TaggedClass<BetaStart>()('BetaStart', {}) {
  readonly [DecisionTypeId] = DecisionTypeId
}

export class BetaResume extends S.TaggedClass<BetaResume>()('BetaResume', { original: S.String }) {
  readonly [DecisionTypeId] = DecisionTypeId
}

export class BetaRepublish extends S.TaggedClass<BetaRepublish>()('BetaRepublish', { original: S.String }) {
  readonly [DecisionTypeId] = DecisionTypeId
}

export type BetaStepDecision = BetaStart | BetaResume | BetaRepublish

export class BetaStepCommand extends S.TaggedClass<BetaStepCommand>()('BetaStepCommand', {
  action: S.Literals(['sync', 'land']),
  branch: S.String,
  betaBranch: S.String,
  workBranch: S.String,
  dirty: S.Array(S.String),
  mergeUnfinished: S.Boolean,
  latest: S.optional(S.Struct({ kind: S.Literals(['Restored', 'Synced', 'Landed']), original: S.String })),
}) {}

type Stepped = Result.Result<BetaStepDecision, BetaRefusal>

const unclean = (command: BetaStepCommand): Stepped | undefined => {
  if (command.mergeUnfinished) return Result.fail({ _tag: 'BetaMergeUnfinished' })
  const [first, ...rest] = command.dirty
  if (first !== undefined) return Result.fail({ _tag: 'BetaDirtyTree', paths: [first, ...rest] })
  return undefined
}

const wrongBranch = (command: BetaStepCommand, expected: string): Stepped =>
  Result.fail({ _tag: 'BetaWrongBranch', branch: command.branch, expected })

const FINISHED = { sync: 'Synced', land: 'Landed' } as const

const stepOf = (command: BetaStepCommand): Stepped => {
  if (command.branch === command.betaBranch) return Result.succeed(BetaStart.make({}))
  const expected = `${command.betaBranch} or ${command.workBranch}`
  if (command.branch !== command.workBranch || command.latest === undefined) return wrongBranch(command, expected)
  const { kind, original } = command.latest
  if (kind === FINISHED[command.action]) return Result.succeed(BetaRepublish.make({ original }))
  if (kind !== 'Restored') return wrongBranch(command, expected)
  return Result.succeed(BetaResume.make({ original }))
}

export const betaStep = Workflow.make(BetaStepCommand, (command): Stepped => unclean(command) ?? stepOf(command))
