import * as S from 'effect/Schema'

export const ManifestFields = S.fromJsonString(S.Record(S.String, S.Unknown))
