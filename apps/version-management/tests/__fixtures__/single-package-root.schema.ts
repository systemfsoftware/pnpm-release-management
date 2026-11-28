import * as S from 'effect/Schema'

export const RootManifest = S.fromJsonString(S.Struct({ name: S.String, version: S.String }))
