import { Workflow } from '@systemfsoftware/effect-cell-types'
import { type BetaRefusal, DecisionTypeId } from '@systemfsoftware/release-language'
import * as Match from 'effect/Match'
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
  landBranch: S.String,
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

const startOrResume = (command: BetaStepCommand): Stepped => {
  if (command.latest?.kind === 'Restored') {
    return Result.succeed(BetaResume.make({ original: command.latest.original }))
  }
  return Result.succeed(BetaStart.make({}))
}

const syncStep = (command: BetaStepCommand): Stepped => {
  if (command.branch !== command.betaBranch) return wrongBranch(command, command.betaBranch)
  return startOrResume(command)
}

const landStep = (command: BetaStepCommand): Stepped => {
  if (command.branch === command.betaBranch) {
    if (command.latest?.kind === 'Restored') return Result.fail({ _tag: 'BetaSyncUnfinished' })
    return Result.succeed(BetaStart.make({}))
  }
  const expected = `${command.betaBranch} or ${command.landBranch}`
  if (command.branch !== command.landBranch || command.latest === undefined) return wrongBranch(command, expected)
  if (command.latest.kind === 'Synced') return wrongBranch(command, expected)
  if (command.latest.kind === 'Landed') {
    return Result.succeed(BetaRepublish.make({ original: command.latest.original }))
  }
  return Result.succeed(BetaResume.make({ original: command.latest.original }))
}

export const betaStep = Workflow.make(
  BetaStepCommand,
  (command): Stepped =>
    unclean(command) ?? Match.value(command.action).pipe(
      Match.when('sync', () => syncStep(command)),
      Match.when('land', () => landStep(command)),
      Match.exhaustive,
    ),
)
