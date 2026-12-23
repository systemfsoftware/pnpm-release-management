import * as Result from 'effect/Result'
import { type Member, type PackageName, PrivatePackageUnknown } from './Workspace.schema.js'

export const releaseMembersOf = (
  members: ReadonlyArray<Member>,
  privatePackages: ReadonlyArray<PackageName>,
): Result.Result<ReadonlyArray<Member>, PrivatePackageUnknown> => {
  const unknown = privatePackages.find((name) =>
    members.every((member) => member.name !== name || member.manifest.private !== true)
  )
  if (unknown !== undefined) return Result.fail(PrivatePackageUnknown.make({ package: unknown }))
  return Result.succeed(
    members.map((member) => ({ ...member, publishable: member.publishable || privatePackages.includes(member.name) })),
  )
}
