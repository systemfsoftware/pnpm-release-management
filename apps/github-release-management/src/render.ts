import { Reporter, type WorkspaceRootNotAbsolute } from '@systemfsoftware/cli-adapter'
import {
  type BetaError,
  type BetaLanded,
  type BetaSynced,
  type GithubReleaseDecision,
  type PlanReport,
  type PullRequestDecision,
  type TagDecision,
} from '@systemfsoftware/github-release-engine'
import {
  type BetaNeedsPnpm,
  type ChannelRefusal,
  type ConfigRefusal,
  FsPath,
  type GithubReleaseRefusal,
  type GitRef,
  type IntentRefusal,
  type LegacyTagUnverified,
  type MemberRefusal,
  type PlanDeferredUnknown,
  type PlanRefusal,
  type PullRequestRefusal,
  type ReleaseBranchUnknown,
  type ReleaseTag,
  type TagAtOtherCommit,
  type TagRefusal,
} from '@systemfsoftware/release-language'
import { Effect, FileSystem } from 'effect'
import * as Match from 'effect/Match'
import { type BoundaryRefusal, OutputUnreadable, OutputUnwritable } from './boundary.schema.js'

type PlatformRefusal = ConfigRefusal | BoundaryRefusal | WorkspaceRootNotAbsolute

export type PlanFailure =
  | PlatformRefusal
  | ChannelRefusal
  | IntentRefusal
  | MemberRefusal
  | PlanRefusal
  | TagRefusal
  | LegacyTagUnverified

export type TagFailure =
  | PlatformRefusal
  | MemberRefusal
  | PlanDeferredUnknown
  | TagRefusal
  | LegacyTagUnverified
  | TagAtOtherCommit

export type ReleaseFailure =
  | PlatformRefusal
  | MemberRefusal
  | PlanRefusal
  | TagRefusal
  | LegacyTagUnverified
  | GithubReleaseRefusal

export type PullRequestFailure =
  | PlatformRefusal
  | ChannelRefusal
  | IntentRefusal
  | MemberRefusal
  | TagRefusal
  | PullRequestRefusal

export type BetaFailure =
  | PlatformRefusal
  | ChannelRefusal
  | BetaError
  | TagRefusal
  | PullRequestRefusal

const refuse = (text: string): Effect.Effect<void, never, Reporter> =>
  Effect.flatMap(Reporter, (reporter) => Effect.andThen(reporter.annotateError(text), () => reporter.exitCode(1)))

const emit = (text: string): Effect.Effect<void, never, Reporter> =>
  Effect.flatMap(Reporter, (reporter) => reporter.emit(text))

const note = (text: string): Effect.Effect<void, never, Reporter> =>
  Effect.flatMap(Reporter, (reporter) => reporter.note(text))

const emitFile = (
  path: string,
): Effect.Effect<void, OutputUnreadable, Reporter | FileSystem.FileSystem> =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const text = yield* fs.readFileString(path).pipe(
      Effect.mapError((cause) => OutputUnreadable.make({ path: FsPath.make(path), reason: cause.message })),
    )
    yield* emit(text.trimEnd())
  })

const appendFile = (
  path: string,
  text: string,
): Effect.Effect<void, OutputUnwritable, FileSystem.FileSystem> =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    yield* fs.writeFileString(path, `${text}\n`, { flag: 'a' }).pipe(
      Effect.mapError((cause) => OutputUnwritable.make({ path: FsPath.make(path), reason: cause.message })),
    )
  })

const legacyTagUnverifiedText = (unverified: LegacyTagUnverified): string =>
  `refused: legacy-tag-unverified, tag: ${unverified.tag}, package: ${unverified.package}@${unverified.version}, reason: ${unverified.reason}`

const releaseBranchUnknownText = (unknown: ReleaseBranchUnknown): string =>
  `refused: release-branch-unknown, branch: ${unknown.branch}; releases run on ${unknown.base} or beta`

const betaNeedsPnpmText = (unsupported: BetaNeedsPnpm): string =>
  `refused: beta-needs-pnpm, beta releases need pnpm versioning, not versioning.strategy ${unsupported.strategy}`

export const renderPlanRefusal = (refusal: PlanFailure): Effect.Effect<void, never, Reporter> =>
  refuse(
    Match.value(refusal).pipe(
      Match.tagsExhaustive({
        ReleaseBranchUnknown: releaseBranchUnknownText,
        BetaNeedsPnpm: betaNeedsPnpmText,
        ConfigUnreadable: (unreadable) => `${unreadable.path}: cannot be read`,
        ConfigMalformed: (malformed) => `${malformed.path}: ${malformed.reason}`,
        ConfigFieldMissing: (missing) => `${missing.path}: missing field ${missing.field}`,
        ConfigFieldInvalid: (invalid) => `${invalid.path}: invalid field ${invalid.field}: ${invalid.reason}`,
        InvalidFlags: (invalid) => `invalid flags: ${invalid.reason}`,
        OutputUnwritable: (unwritable) => `cannot write ${unwritable.path}: ${unwritable.reason}`,
        OutputUnreadable: (unreadable) => `cannot read ${unreadable.path}: ${unreadable.reason}`,
        WorkspaceRootNotAbsolute: (notAbsolute) => `refused: workspace-root-not-absolute, path: ${notAbsolute.given}`,
        IntentFrontmatterMalformed: (malformed) => `refused: intent-frontmatter-malformed, path: ${malformed.path}`,
        IntentUnknownPackage: () => 'refused: intent-unknown-package',
        IntentSlugTaken: () => 'refused: intent-slug-taken',
        ManifestUnreadable: (unreadable) => `refused: manifest-unreadable, path: ${unreadable.path}`,
        ManifestInvalid: (invalid) => `refused: manifest-invalid, path: ${invalid.path}`,
        CommandUnstartable: (unstartable) => `${unstartable.command} could not be started: ${unstartable.reason}`,
        PrivatePackageUnknown: (unknown) => `refused: private-package-unknown, package: ${unknown.package}`,
        PlanDeferredUnknown: (unknown) => `unknown deferred package(s): ${unknown.packages.join(', ')}`,
        PlanCapturedMalformed: (malformed) => `refused: plan-captured-malformed, path: ${malformed.path}`,
        TagCapturedMalformed: (malformed) => `refused: tag-captured-malformed, path: ${malformed.path}`,
        TagExcludedMalformed: (malformed) => `refused: tag-excluded-malformed, path: ${malformed.path}`,
        TagGitFailed: (failed) => `git command failed: ${failed.command}\n${failed.stderr}`,
        LegacyTagUnverified: legacyTagUnverifiedText,
      }),
    ),
  )

export const renderTagRefusal = (refusal: TagFailure): Effect.Effect<void, never, Reporter> =>
  refuse(
    Match.value(refusal).pipe(
      Match.tagsExhaustive({
        ConfigUnreadable: (unreadable) => `${unreadable.path}: cannot be read`,
        ConfigMalformed: (malformed) => `${malformed.path}: ${malformed.reason}`,
        ConfigFieldMissing: (missing) => `${missing.path}: missing field ${missing.field}`,
        ConfigFieldInvalid: (invalid) => `${invalid.path}: invalid field ${invalid.field}: ${invalid.reason}`,
        InvalidFlags: (invalid) => `invalid flags: ${invalid.reason}`,
        OutputUnwritable: (unwritable) => `cannot write ${unwritable.path}: ${unwritable.reason}`,
        OutputUnreadable: (unreadable) => `cannot read ${unreadable.path}: ${unreadable.reason}`,
        WorkspaceRootNotAbsolute: (notAbsolute) => `refused: workspace-root-not-absolute, path: ${notAbsolute.given}`,
        ManifestUnreadable: (unreadable) => `refused: manifest-unreadable, path: ${unreadable.path}`,
        ManifestInvalid: (invalid) => `refused: manifest-invalid, path: ${invalid.path}`,
        CommandUnstartable: (unstartable) => `${unstartable.command} could not be started: ${unstartable.reason}`,
        PrivatePackageUnknown: (unknown) => `refused: private-package-unknown, package: ${unknown.package}`,
        PlanDeferredUnknown: (unknown) => `unknown excluded package(s): ${unknown.packages.join(', ')}`,
        TagCapturedMalformed: (malformed) => `cannot read captured file: ${malformed.path}`,
        TagExcludedMalformed: (malformed) => `cannot read exclude file: ${malformed.path}`,
        TagGitFailed: (failed) => `git command failed: ${failed.command}\n${failed.stderr}`,
        LegacyTagUnverified: legacyTagUnverifiedText,
        TagAtOtherCommit: (other) =>
          `refused: tag-at-other-commit, tag: ${other.tag} already exists on the remote at ${other.found}, this release tags ${other.expected}`,
      }),
    ),
  )

export const renderReleaseRefusal = (refusal: ReleaseFailure): Effect.Effect<void, never, Reporter> =>
  refuse(
    Match.value(refusal).pipe(
      Match.tagsExhaustive({
        ConfigUnreadable: (unreadable) => `${unreadable.path}: cannot be read`,
        ConfigMalformed: (malformed) => `${malformed.path}: ${malformed.reason}`,
        ConfigFieldMissing: (missing) => `${missing.path}: missing field ${missing.field}`,
        ConfigFieldInvalid: (invalid) => `${invalid.path}: invalid field ${invalid.field}: ${invalid.reason}`,
        InvalidFlags: (invalid) => `invalid flags: ${invalid.reason}`,
        OutputUnwritable: (unwritable) => `cannot write ${unwritable.path}: ${unwritable.reason}`,
        OutputUnreadable: (unreadable) => `cannot read ${unreadable.path}: ${unreadable.reason}`,
        WorkspaceRootNotAbsolute: (notAbsolute) => `refused: workspace-root-not-absolute, path: ${notAbsolute.given}`,
        ManifestUnreadable: (unreadable) => `refused: manifest-unreadable, path: ${unreadable.path}`,
        ManifestInvalid: (invalid) => `refused: manifest-invalid, path: ${invalid.path}`,
        CommandUnstartable: (unstartable) => `${unstartable.command} could not be started: ${unstartable.reason}`,
        PrivatePackageUnknown: (unknown) => `refused: private-package-unknown, package: ${unknown.package}`,
        PlanDeferredUnknown: (unknown) => `refused: plan-deferred-unknown, packages: ${unknown.packages.join(', ')}`,
        PlanCapturedMalformed: (malformed) => `refused: plan-captured-malformed, path: ${malformed.path}`,
        TagCapturedMalformed: (malformed) => `refused: tag-captured-malformed, path: ${malformed.path}`,
        TagExcludedMalformed: (malformed) => `refused: tag-excluded-malformed, path: ${malformed.path}`,
        TagGitFailed: (failed) => `git command failed: ${failed.command}\n${failed.stderr}`,
        LegacyTagUnverified: legacyTagUnverifiedText,
        ReleaseChangelogMissing: (missing) =>
          `Missing changelog for ${missing.package}@${missing.version}: expected ${missing.changelog} to hold the generated changelog. Did the version step run before this one?`,
        ReleaseChangelogEmpty: (empty) =>
          `Empty changelog for ${empty.package}@${empty.version}: expected ${empty.changelog} to hold the generated changelog. Did the version step run before this one?`,
      }),
    ),
  )

export const renderPullRequestRefusal = (
  refusal: PullRequestFailure,
): Effect.Effect<void, never, Reporter> =>
  refuse(
    Match.value(refusal).pipe(
      Match.tagsExhaustive({
        ReleaseBranchUnknown: releaseBranchUnknownText,
        BetaNeedsPnpm: betaNeedsPnpmText,
        ConfigUnreadable: (unreadable) => `${unreadable.path}: cannot be read`,
        ConfigMalformed: (malformed) => `${malformed.path}: ${malformed.reason}`,
        ConfigFieldMissing: (missing) => `${missing.path}: missing field ${missing.field}`,
        ConfigFieldInvalid: (invalid) => `${invalid.path}: invalid field ${invalid.field}: ${invalid.reason}`,
        InvalidFlags: (invalid) => `invalid flags: ${invalid.reason}`,
        OutputUnwritable: (unwritable) => `cannot write ${unwritable.path}: ${unwritable.reason}`,
        OutputUnreadable: (unreadable) => `cannot read ${unreadable.path}: ${unreadable.reason}`,
        WorkspaceRootNotAbsolute: (notAbsolute) => `refused: workspace-root-not-absolute, path: ${notAbsolute.given}`,
        IntentFrontmatterMalformed: (malformed) => `refused: intent-frontmatter-malformed, path: ${malformed.path}`,
        IntentUnknownPackage: () => 'refused: intent-unknown-package',
        ManifestUnreadable: (unreadable) => `refused: manifest-unreadable, path: ${unreadable.path}`,
        ManifestInvalid: (invalid) => `refused: manifest-invalid, path: ${invalid.path}`,
        CommandUnstartable: (unstartable) => `${unstartable.command} could not be started: ${unstartable.reason}`,
        PrivatePackageUnknown: (unknown) => `refused: private-package-unknown, package: ${unknown.package}`,
        IntentSlugTaken: () => 'refused: intent-slug-taken',
        TagCapturedMalformed: (malformed) => `refused: tag-captured-malformed, path: ${malformed.path}`,
        TagExcludedMalformed: (malformed) => `refused: tag-excluded-malformed, path: ${malformed.path}`,
        TagGitFailed: (failed) => `git command failed: ${failed.command}\n${failed.stderr}`,
        PullRequestBodyUnreadable: (unreadable) => `cannot read body file: ${unreadable.path}`,
        PullRequestHeadInvalid: (invalid) => `invalid pull request head: ${invalid.branch}`,
        PullRequestUnversioned: (unversioned) =>
          `refused: pull-request-unversioned, pending intents: ${unversioned.pending}. Run \`version-management bump\` first: pr opens the release PR from the bumped tree`,
        PullRequestTreeUnreadable: (unreadable) => `cannot read the working tree: ${unreadable.reason}`,
        PullRequestGitFailed: (failed) => `git command failed: ${failed.command}\n${failed.stderr}`,
      }),
    ),
  )

const syncedLine = (synced: BetaSynced): string => {
  const request = `pull request #${synced.number} syncing beta with ${synced.base}; merge it with a merge commit`
  if (synced.opened) return `opened ${request}`
  return `updated ${request}`
}

export const renderBetaSynced = (synced: BetaSynced): Effect.Effect<void, never, Reporter> =>
  Effect.gen(function*() {
    yield* emit(syncedLine(synced))
    for (const kept of synced.kept) {
      yield* note(`kept the higher beta version ${kept}`)
    }
  })

export const renderBetaLanded = (landed: BetaLanded): Effect.Effect<void, never, Reporter> => {
  if (landed.opened) return emit(`opened pull request #${landed.number} landing beta`)
  return emit(`updated pull request #${landed.number} landing beta`)
}

export const renderBetaRefusal = (refusal: BetaFailure): Effect.Effect<void, never, Reporter> =>
  refuse(
    Match.value(refusal).pipe(
      Match.tags({
        BetaNeedsPnpm: betaNeedsPnpmText,
        BetaWrongBranch: (wrong) => `refused: beta-wrong-branch, on ${wrong.branch}; run on ${wrong.expected}`,
        BetaDirtyTree: (dirty) => `refused: beta-dirty-tree, commit or remove first: ${dirty.paths.join(', ')}`,
        BetaMergeUnfinished: () => 'refused: beta-merge-unfinished, commit the merge, then run the command again',
        BetaMergeConflict: (conflict) =>
          `refused: beta-merge-conflict, paths: ${
            conflict.paths.join(', ')
          }. Resolve them, commit the merge, then run the command again`,
        BetaGitFailed: (failed) => `git command failed: ${failed.command}\n${failed.stderr}`,
        PullRequestGitFailed: (failed) => `git command failed: ${failed.command}\n${failed.stderr}`,
        TagGitFailed: (failed) => `git command failed: ${failed.command}\n${failed.stderr}`,
      }),
      Match.orElse((other) => `refused: ${JSON.stringify(other)}`),
    ),
  )

export interface TagOptions {
  readonly output: string | undefined
  readonly json: boolean
  readonly dryRun: boolean
}

const previewLines = (
  tags: ReadonlyArray<ReleaseTag>,
  options: TagOptions,
): Effect.Effect<void, OutputUnreadable | OutputUnwritable, Reporter | FileSystem.FileSystem> =>
  Effect.gen(function*() {
    if (options.output !== undefined) {
      yield* note(`wrote ${tags.length} captured package(s) to ${options.output}`)
    }
    if (options.json) {
      if (options.output === undefined) {
        yield* emit(JSON.stringify(tags, null, 2))
        return
      }
      yield* emitFile(options.output)
      return
    }
    yield* Effect.forEach(tags, (tag) => note(`would tag ${tag}`), { discard: true })
    yield* note(`dry run: ${tags.length} tag(s)`)
  })

const upToDateLines = (
  count: number,
  options: TagOptions,
): Effect.Effect<void, OutputUnreadable, Reporter | FileSystem.FileSystem> =>
  Effect.gen(function*() {
    if (options.output !== undefined) {
      yield* note(`wrote ${count} captured package(s) to ${options.output}`)
      if (options.json) {
        yield* emitFile(options.output)
        return
      }
      yield* note(`dry run: ${count} tag(s)`)
      return
    }
    if (options.json) {
      yield* emit('[]')
      return
    }
    if (options.dryRun) {
      yield* note(`dry run: ${count} tag(s)`)
      return
    }
    yield* emit('no new tags to push')
  })

export const renderTag = (
  decision: TagDecision,
  options: TagOptions,
): Effect.Effect<void, OutputUnreadable | OutputUnwritable, Reporter | FileSystem.FileSystem> =>
  Match.value(decision).pipe(
    Match.tagsExhaustive({
      TagPreview: (preview) => previewLines(preview.tags, options),
      TagUpToDate: (upToDate) => upToDateLines(upToDate.tags, options),
      TagPushed: (pushed) => emit(`pushed ${pushed.tags.length} tag(s): ${pushed.tags.join(', ')}`),
    }),
  )

export const renderPlan = (
  report: PlanReport,
  output: string | undefined,
): Effect.Effect<void, OutputUnwritable, Reporter | FileSystem.FileSystem> =>
  Effect.gen(function*() {
    yield* Effect.forEach(
      report.unpublished,
      (name) => note(`${name} is listed as deferred but is not a package in this workspace; ignoring it.`),
      { discard: true },
    )
    yield* Effect.forEach(
      report.legacy,
      (release) =>
        note(
          `plan-release: legacy release ${release.tag} (${release.package}@${release.version})`,
        ),
      { discard: true },
    )
    yield* note(
      `plan-release: pending_intents=${report.pendingIntents} this_cycle=${report.thisCycle} ` +
        `deferred=${report.deferred} -> phase=${report.phase}`,
    )
    if (report.phase === 'none' && report.pendingIntents === 0) {
      yield* note('plan-release: nothing pending and nothing owed; nothing to do')
    }
    if (report.phase === 'none' && report.pendingIntents > 0) {
      yield* note('plan-release: nothing owed; the version step decides whether a release PR is due')
    }
    const block = [
      `phase=${report.phase}`,
      `pending_intents=${report.pendingIntents}`,
      `this_cycle=${report.thisCycle}`,
      `deferred=${report.deferred}`,
    ].join('\n')
    if (output === undefined) {
      yield* emit(block)
      return
    }
    yield* appendFile(output, block)
  })

export const renderRelease = (decision: GithubReleaseDecision): Effect.Effect<void, never, Reporter> =>
  Match.value(decision).pipe(
    Match.tagsExhaustive({
      GithubReleaseEmpty: () => emit('no this-cycle releases — empty captured set'),
      GithubReleaseAsserted: (asserted) => emit(`assert ok: ${asserted.count} changelog(s) present`),
      GithubReleasePreview: (preview) =>
        Effect.gen(function*() {
          yield* Effect.forEach(
            preview.tags,
            (tag) => note(`would create release ${tag}`),
            { discard: true },
          )
          yield* note(`dry run: ${preview.tags.length} release(s)`)
        }),
      GithubReleaseSkipped: (skipped) => emit(`created 0 release(s), skipped ${skipped.tags.length}`),
      GithubReleaseCreated: (created) =>
        emit(`created ${created.created.length} release(s), skipped ${created.skipped}`),
    }),
  )

const pullRequestLines = (decision: PullRequestDecision): Effect.Effect<void, never, Reporter> =>
  Match.value(decision).pipe(
    Match.tagsExhaustive({
      PullRequestCreated: (created) => emit(`created release PR #${created.number}`),
      PullRequestUpdated: (updated) => emit(`updated release PR #${updated.number}`),
      PullRequestClosed: (closed) =>
        Effect.gen(function*() {
          yield* emit('no version changes on the tree — nothing to release')
          if (closed.branch.deleted) {
            yield* note(`closed release PR #${closed.number} and deleted ${closed.branch.branch}`)
            return
          }
          yield* note(`closed release PR #${closed.number}; ${closed.branch.branch} was already gone`)
        }),
      PullRequestVacant: () => emit('no version changes on the tree — nothing to release'),
    }),
  )

const pullRequestOutputs = (decision: PullRequestDecision, branch: GitRef): ReadonlyArray<string> =>
  Match.value(decision).pipe(
    Match.tagsExhaustive({
      PullRequestCreated: (created) => [
        'outcome=created',
        'phase=version',
        `number=${created.number}`,
        `branch=${branch}`,
      ],
      PullRequestUpdated: (updated) => [
        'outcome=updated',
        'phase=version',
        `number=${updated.number}`,
        `branch=${branch}`,
      ],
      PullRequestClosed: (closed) => ['outcome=closed', `number=${closed.number}`, `branch=${closed.branch.branch}`],
      PullRequestVacant: (vacant) => ['outcome=vacant', `branch=${vacant.branch}`],
    }),
  )

export interface PullRequestOptions {
  readonly branch: GitRef
  readonly output: string | undefined
}

export const renderPullRequest = (
  decision: PullRequestDecision,
  options: PullRequestOptions,
): Effect.Effect<void, OutputUnwritable, Reporter | FileSystem.FileSystem> =>
  Effect.gen(function*() {
    yield* pullRequestLines(decision)
    if (options.output === undefined) return
    yield* appendFile(options.output, pullRequestOutputs(decision, options.branch).join('\n'))
  })
