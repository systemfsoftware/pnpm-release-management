import * as S from 'effect/Schema'

export const CapturedFile = S.fromJsonString(S.Array(S.Record(S.String, S.Unknown)))
