import * as S from 'effect/Schema'

export const BetaWrongBranch = S.TaggedStruct('BetaWrongBranch', { branch: S.String, expected: S.String })
export type BetaWrongBranch = S.Schema.Type<typeof BetaWrongBranch>

export const BetaDirtyTree = S.TaggedStruct('BetaDirtyTree', { paths: S.NonEmptyArray(S.String) })
export type BetaDirtyTree = S.Schema.Type<typeof BetaDirtyTree>

export const BetaMergeUnfinished = S.TaggedStruct('BetaMergeUnfinished', {})
export type BetaMergeUnfinished = S.Schema.Type<typeof BetaMergeUnfinished>

export const BetaSyncUnfinished = S.TaggedStruct('BetaSyncUnfinished', {})
export type BetaSyncUnfinished = S.Schema.Type<typeof BetaSyncUnfinished>

export const BetaMergeConflict = S.TaggedStruct('BetaMergeConflict', { paths: S.NonEmptyArray(S.String) })
export type BetaMergeConflict = S.Schema.Type<typeof BetaMergeConflict>

export const BetaGitFailed = S.TaggedStruct('BetaGitFailed', { command: S.String, stderr: S.String })
export type BetaGitFailed = S.Schema.Type<typeof BetaGitFailed>

export const BetaRefusal = S.Union([
  BetaWrongBranch,
  BetaDirtyTree,
  BetaMergeUnfinished,
  BetaSyncUnfinished,
  BetaMergeConflict,
  BetaGitFailed,
])
export type BetaRefusal = S.Schema.Type<typeof BetaRefusal>
