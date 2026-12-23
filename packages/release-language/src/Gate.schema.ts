import * as S from 'effect/Schema'
import { Bump } from './Intent.schema.js'
import { CommitSha } from './Tag.schema.js'
import { PackageName, PackageVersion, RelativePath, ReleaseTag } from './Workspace.schema.js'

export const ChangeRange = S.Struct({
  head: CommitSha,
  base: CommitSha,
  mergeBase: CommitSha,
})
export type ChangeRange = S.Schema.Type<typeof ChangeRange>

export const PathChange = S.Struct({
  path: RelativePath,
  status: S.Literals(['added', 'modified', 'deleted']),
})
export type PathChange = S.Schema.Type<typeof PathChange>

export const AutoMerge = S.Struct({
  tree: CommitSha,
  conflicted: S.Array(RelativePath),
})
export type AutoMerge = S.Schema.Type<typeof AutoMerge>

export const RangeCommit = S.Struct({
  sha: CommitSha,
  parents: S.Array(CommitSha),
  changes: S.Array(PathChange),
  residue: S.Array(RelativePath),
})
export type RangeCommit = S.Schema.Type<typeof RangeCommit>

export const TurboTask = S.Struct({
  taskId: S.NonEmptyString,
  package: S.NonEmptyString,
  hash: S.NonEmptyString,
  dependencies: S.Array(S.NonEmptyString),
  inputs: S.Record(S.String, S.String),
  externalHash: S.String,
})
export type TurboTask = S.Schema.Type<typeof TurboTask>

export const TurboRun = S.Struct({
  tasks: S.Array(TurboTask),
  globalFiles: S.Record(S.String, S.String),
  globalOther: S.String,
})
export type TurboRun = S.Schema.Type<typeof TurboRun>

export const TurboComparison = S.Struct({
  task: S.NonEmptyString,
  base: TurboRun,
  head: TurboRun,
})
export type TurboComparison = S.Schema.Type<typeof TurboComparison>

export const ReleaseCandidate = S.Struct({
  commit: CommitSha,
  parent: CommitSha,
  consumed: S.Array(RelativePath),
  intentOnly: S.Boolean,
})
export type ReleaseCandidate = S.Schema.Type<typeof ReleaseCandidate>

export const ReleaseReplayed = S.TaggedStruct('ReleaseReplayed', {
  divergent: S.Array(RelativePath),
})
export type ReleaseReplayed = S.Schema.Type<typeof ReleaseReplayed>

export const ReleaseUnreplayed = S.TaggedStruct('ReleaseUnreplayed', {
  reason: S.String,
})
export type ReleaseUnreplayed = S.Schema.Type<typeof ReleaseUnreplayed>

export const ReplayOutcome = S.Union([ReleaseReplayed, ReleaseUnreplayed])
export type ReplayOutcome = S.Schema.Type<typeof ReplayOutcome>

export const ReleaseCheck = S.Struct({
  candidate: ReleaseCandidate,
  outcome: ReplayOutcome,
  staleSurfaces: S.Array(RelativePath),
  releaseLike: S.Boolean,
})
export type ReleaseCheck = S.Schema.Type<typeof ReleaseCheck>

export const ReleaseIdentical = S.TaggedStruct('ReleaseIdentical', {})
export type ReleaseIdentical = S.Schema.Type<typeof ReleaseIdentical>

export const ReleaseTagUnavailable = S.TaggedStruct('ReleaseTagUnavailable', {
  tag: ReleaseTag,
  reason: S.String,
})
export type ReleaseTagUnavailable = S.Schema.Type<typeof ReleaseTagUnavailable>

export const ReleaseDiffers = S.TaggedStruct('ReleaseDiffers', {
  files: S.Array(RelativePath),
  manifest: S.Array(S.String),
  outside: S.Array(RelativePath),
})
export type ReleaseDiffers = S.Schema.Type<typeof ReleaseDiffers>

export const ReleaseUncheckable = S.TaggedStruct('ReleaseUncheckable', {
  reason: S.String,
})
export type ReleaseUncheckable = S.Schema.Type<typeof ReleaseUncheckable>

export const ReleaseComparison = S.Union([
  ReleaseIdentical,
  ReleaseTagUnavailable,
  ReleaseDiffers,
  ReleaseUncheckable,
])
export type ReleaseComparison = S.Schema.Type<typeof ReleaseComparison>

export const PackageWaiverEvidence = S.Struct({
  package: PackageName,
  version: PackageVersion,
  prerelease: S.Boolean,
  comparison: S.optional(ReleaseComparison),
})
export type PackageWaiverEvidence = S.Schema.Type<typeof PackageWaiverEvidence>

export const IntentRestoreUndone = S.TaggedStruct('IntentRestoreUndone', {})
export type IntentRestoreUndone = S.Schema.Type<typeof IntentRestoreUndone>

export const IntentRestoreDiffers = S.TaggedStruct('IntentRestoreDiffers', {
  commit: CommitSha,
  paths: S.NonEmptyArray(RelativePath),
})
export type IntentRestoreDiffers = S.Schema.Type<typeof IntentRestoreDiffers>

export const IntentRestoreUncheckable = S.TaggedStruct('IntentRestoreUncheckable', {
  reason: S.String,
})
export type IntentRestoreUncheckable = S.Schema.Type<typeof IntentRestoreUncheckable>

export const IntentRestore = S.Union([IntentRestoreUndone, IntentRestoreDiffers, IntentRestoreUncheckable])
export type IntentRestore = S.Schema.Type<typeof IntentRestore>

export const DroppedIntentEvidence = S.Struct({
  path: RelativePath,
  restore: IntentRestore,
})
export type DroppedIntentEvidence = S.Schema.Type<typeof DroppedIntentEvidence>

export const BaseIntent = S.Struct({
  path: RelativePath,
  packages: S.optional(S.Array(S.Struct({ name: PackageName, bump: Bump }))),
})
export type BaseIntent = S.Schema.Type<typeof BaseIntent>

export const GateUnknownPackage = S.TaggedStruct('GateUnknownPackage', {
  path: RelativePath,
  package: PackageName,
})
export type GateUnknownPackage = S.Schema.Type<typeof GateUnknownPackage>

export const GateIntentMissing = S.TaggedStruct('GateIntentMissing', {
  packages: S.NonEmptyArray(PackageName),
})
export type GateIntentMissing = S.Schema.Type<typeof GateIntentMissing>

export const GateReleaseDiverged = S.TaggedStruct('GateReleaseDiverged', {
  commit: CommitSha,
  paths: S.NonEmptyArray(RelativePath),
})
export type GateReleaseDiverged = S.Schema.Type<typeof GateReleaseDiverged>

export const GateReleaseUnreplayable = S.TaggedStruct('GateReleaseUnreplayable', {
  commit: CommitSha,
  reason: S.String,
})
export type GateReleaseUnreplayable = S.Schema.Type<typeof GateReleaseUnreplayable>

export const GateReleaseStale = S.TaggedStruct('GateReleaseStale', {
  commit: CommitSha,
  paths: S.NonEmptyArray(RelativePath),
})
export type GateReleaseStale = S.Schema.Type<typeof GateReleaseStale>

export const GateBaseIntentMalformed = S.TaggedStruct('GateBaseIntentMalformed', {
  path: RelativePath,
})
export type GateBaseIntentMalformed = S.Schema.Type<typeof GateBaseIntentMalformed>

export const DroppedRelease = S.Struct({
  package: PackageName,
  pending: Bump,
  remaining: S.optional(Bump),
  intents: S.Array(RelativePath),
  reason: S.optional(S.String),
})
export type DroppedRelease = S.Schema.Type<typeof DroppedRelease>

export const GateReleaseDropped = S.TaggedStruct('GateReleaseDropped', {
  dropped: S.NonEmptyArray(DroppedRelease),
})
export type GateReleaseDropped = S.Schema.Type<typeof GateReleaseDropped>

export const GatePrereleaseOnBase = S.TaggedStruct('GatePrereleaseOnBase', {
  packages: S.NonEmptyArray(S.String),
})
export type GatePrereleaseOnBase = S.Schema.Type<typeof GatePrereleaseOnBase>

export const GateSyncDiverged = S.TaggedStruct('GateSyncDiverged', {
  merged: S.String,
  paths: S.NonEmptyArray(S.String),
})
export type GateSyncDiverged = S.Schema.Type<typeof GateSyncDiverged>

export const GateRefusal = S.Union([
  GatePrereleaseOnBase,
  GateSyncDiverged,
  GateUnknownPackage,
  GateIntentMissing,
  GateReleaseDiverged,
  GateReleaseUnreplayable,
  GateReleaseStale,
  GateBaseIntentMalformed,
  GateReleaseDropped,
])
export type GateRefusal = S.Schema.Type<typeof GateRefusal>

export class EvidenceFileUnreadable extends S.TaggedError<EvidenceFileUnreadable>()('EvidenceFileUnreadable', {
  path: S.String,
}) {}

export class EvidenceCommandFailed extends S.TaggedError<EvidenceCommandFailed>()('EvidenceCommandFailed', {
  program: S.String,
  detail: S.String,
}) {}

export class EvidenceShallowClone extends S.TaggedError<EvidenceShallowClone>()('EvidenceShallowClone', {
  root: S.String,
}) {}

export class TurboPinUnusable extends S.TaggedError<TurboPinUnusable>()('TurboPinUnusable', {
  detail: S.String,
}) {}

export const TurboConfigFile = S.Literals(['turbo.json', 'turbo.jsonc'])
export type TurboConfigFile = S.Schema.Type<typeof TurboConfigFile>

export class PathsGateUnderTurbo extends S.TaggedError<PathsGateUnderTurbo>()('PathsGateUnderTurbo', {
  turboConfig: TurboConfigFile,
}) {}

export class WorktreeUnavailable extends S.TaggedError<WorktreeUnavailable>()('WorktreeUnavailable', {
  detail: S.String,
}) {}

export class ProcessUnstartable extends S.TaggedError<ProcessUnstartable>()('ProcessUnstartable', {
  program: S.String,
  reason: S.String,
}) {}

export class ProcessUnobservable extends S.TaggedError<ProcessUnobservable>()('ProcessUnobservable', {
  program: S.String,
  reason: S.String,
}) {}

export class TurboDryRunUnreadable extends S.TaggedError<TurboDryRunUnreadable>()('TurboDryRunUnreadable', {
  context: S.String,
  reason: S.String,
}) {}

export class TurboDryRunDrifted extends S.TaggedError<TurboDryRunDrifted>()('TurboDryRunDrifted', {
  context: S.String,
  reason: S.String,
}) {}

export const EvidenceRefusal = S.Union([
  EvidenceFileUnreadable,
  EvidenceCommandFailed,
  EvidenceShallowClone,
  TurboPinUnusable,
  PathsGateUnderTurbo,
  WorktreeUnavailable,
  ProcessUnstartable,
  ProcessUnobservable,
  TurboDryRunUnreadable,
  TurboDryRunDrifted,
])
export type EvidenceRefusal = S.Schema.Type<typeof EvidenceRefusal>
