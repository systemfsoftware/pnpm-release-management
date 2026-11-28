import { PackageManifestWire } from '@systemfsoftware/release-language'
import * as S from 'effect/Schema'

export const ManifestText = S.fromJsonString(PackageManifestWire)
export type ManifestText = S.Schema.Type<typeof ManifestText>

export const JsonObject = S.fromJsonString(S.Record(S.String, S.Unknown))
export type JsonObject = S.Schema.Type<typeof JsonObject>

export const WorkspaceListing = S.fromJsonString(S.Array(S.Struct({ path: S.String })))
export type WorkspaceListing = S.Schema.Type<typeof WorkspaceListing>
