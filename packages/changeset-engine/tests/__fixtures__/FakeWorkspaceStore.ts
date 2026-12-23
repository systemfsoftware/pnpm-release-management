import { type Member, RelativePath, RepoRoot, WorkspaceStore } from '@systemfsoftware/release-language'
import { Effect } from 'effect'
import * as Layer from 'effect/Layer'

export const fakeWorkspaceStore = (members: ReadonlyArray<Member>, rootManifest = '{}') =>
  Layer.succeed(WorkspaceStore, {
    root: RepoRoot.make('/repo'),
    listMembers: () => Effect.succeed(members),
    readManifest: () => Effect.die(new Error('FakeWorkspaceStore.readManifest is not used by these cells')),
    readFileFromRoot: () => Effect.succeed({ path: RelativePath.make('package.json'), text: rootManifest }),
    changelogStorage: () => Effect.die(new Error('FakeWorkspaceStore.changelogStorage is not used by these cells')),
  })
