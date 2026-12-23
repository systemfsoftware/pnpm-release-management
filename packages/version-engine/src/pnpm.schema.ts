import {
  ChangelogStorage,
  Intent,
  Member,
  PackageName,
  PackageVersion,
  RelativePath,
} from '@systemfsoftware/release-language'
import * as S from 'effect/Schema'
import { VersionTarget } from './bump.schema.js'

export const PnpmBumpInput = S.Struct({
  strategy: S.Literal('pnpm'),
  changelogDir: RelativePath,
  surfaces: S.Array(VersionTarget),
})
export type PnpmBumpInput = S.Schema.Type<typeof PnpmBumpInput>

export const RootPackage = S.fromJsonString(S.Struct({
  name: S.optional(PackageName),
  version: S.optional(PackageVersion),
  private: S.optional(S.Boolean),
}))

export class PnpmAdmitCommand extends S.TaggedClass<PnpmAdmitCommand>()(
  'PnpmAdmitCommand',
  {
    pnpmVersion: PackageVersion,
    changelogStorage: ChangelogStorage,
    changelogDir: RelativePath,
    surfaces: S.Array(VersionTarget),
    // Every package a changeset can name: the workspace members and a named root.
    members: S.Array(Member),
    intents: S.Array(Intent),
  },
) {}
