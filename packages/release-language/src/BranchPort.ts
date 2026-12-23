import { Context, type Effect } from 'effect'
import type { BetaGitFailed } from './Beta.schema.js'
import type { RemoteName } from './Tag.schema.js'
import type { GitRef, RelativePath } from './Workspace.schema.js'

type Git<A> = Effect.Effect<A, BetaGitFailed, never>

export interface BranchPort {
  readonly currentBranch: () => Git<string>
  readonly dirtyPaths: () => Git<ReadonlyArray<string>>
  readonly mergeUnfinished: () => Git<boolean>
  readonly fetch: (remote: RemoteName, branch: GitRef) => Git<void>
  readonly mergeBase: (left: string, right: string) => Git<string>
  readonly revision: (rev: string) => Git<string>
  readonly fileAt: (rev: string, path: RelativePath) => Git<string | undefined>
  readonly restoreFile: (rev: string, path: RelativePath) => Git<void>
  readonly writeFile: (path: RelativePath, text: string) => Git<void>
  readonly firstParentMessagesNewestFirst: (since: string) => Git<ReadonlyArray<string>>
  readonly startBranch: (branch: GitRef) => Git<void>
  readonly switchTo: (branch: GitRef) => Git<void>
  readonly commitAll: (message: string) => Git<void>
  readonly mergeReturningConflicts: (rev: string, message: string) => Git<ReadonlyArray<string>>
  readonly squashOnto: (parent: string, message: string) => Git<void>
  readonly pushBranch: (remote: RemoteName, branch: GitRef) => Git<void>
}

export const BranchPort: Context.Service<BranchPort, BranchPort> = Context.Service<BranchPort, BranchPort>(
  'BranchPort',
)
