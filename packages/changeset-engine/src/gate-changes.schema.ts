import * as S from 'effect/Schema'

export const ManifestVersion = S.fromJsonString(S.Struct({ version: S.optional(S.String) }))
