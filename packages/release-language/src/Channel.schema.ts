import * as S from 'effect/Schema'
import { GitRef } from './Workspace.schema.js'

export const Channel = S.Literals(['stable', 'beta'])
export type Channel = S.Schema.Type<typeof Channel>

export const ReleaseBranchUnknown = S.TaggedStruct('ReleaseBranchUnknown', { branch: S.String, base: GitRef })
export type ReleaseBranchUnknown = S.Schema.Type<typeof ReleaseBranchUnknown>

export const BetaNeedsPnpm = S.TaggedStruct('BetaNeedsPnpm', { strategy: S.String })
export type BetaNeedsPnpm = S.Schema.Type<typeof BetaNeedsPnpm>

export const ChannelRefusal = S.Union([ReleaseBranchUnknown, BetaNeedsPnpm])
export type ChannelRefusal = S.Schema.Type<typeof ChannelRefusal>
