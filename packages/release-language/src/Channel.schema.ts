import * as S from 'effect/Schema'
import { GitRef } from './Workspace.schema.js'

export const Channel = S.Literals(['stable', 'beta'])
export type Channel = S.Schema.Type<typeof Channel>

export const ReleaseBranchUnknown = S.TaggedStruct('ReleaseBranchUnknown', { branch: S.String, base: GitRef })
export type ReleaseBranchUnknown = S.Schema.Type<typeof ReleaseBranchUnknown>
