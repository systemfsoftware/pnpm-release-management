import * as S from 'effect/Schema'

export const ReleasedManifest = S.fromJsonString(S.StructWithRest(
  S.Struct({
    name: S.optional(S.String),
    version: S.optional(S.String),
    dependencies: S.optional(S.Record(S.String, S.String)),
    peerDependencies: S.optional(S.Record(S.String, S.String)),
    optionalDependencies: S.optional(S.Record(S.String, S.String)),
  }),
  [S.Record(S.String, S.Unknown)],
))
export type ReleasedManifest = S.Schema.Type<typeof ReleasedManifest>
