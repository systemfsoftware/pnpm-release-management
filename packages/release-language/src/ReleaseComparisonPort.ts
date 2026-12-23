import { Context, type Effect } from 'effect'
import type { EvidenceRefusal, ReleaseComparison } from './Gate.schema.js'
import type { CommitSha } from './Tag.schema.js'
import type { Member, RepoRoot } from './Workspace.schema.js'

export interface ReleaseComparisonPort {
  readonly compare: (
    root: RepoRoot,
    head: CommitSha,
    member: Member,
    members: ReadonlyArray<Member>,
  ) => Effect.Effect<ReleaseComparison, EvidenceRefusal>
}

export const ReleaseComparisonPort: Context.Service<
  ReleaseComparisonPort,
  ReleaseComparisonPort
> = Context.Service<ReleaseComparisonPort, ReleaseComparisonPort>('ReleaseComparisonPort')
