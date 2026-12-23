import * as S from 'effect/Schema'

export const JsonObject = S.fromJsonString(S.Record(S.String, S.Unknown))
