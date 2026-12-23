import { Cell, Wire } from '@systemfsoftware/effect-cell-types'
import {
  type BaseIntent,
  type Bump,
  ChangeEvidencePort,
  type ChangeEvidenceRefusal,
  type ChangeRange,
  ChangesetStore,
  type ConfigRefusal,
  FsPath,
  GitRef,
  type Intent,
  type IntentRefusal,
  isIntentPath,
  isPrerelease,
  type Member,
  type MemberRefusal,
  PackageName,
  type PackageWaiverEvidence,
  parseIntentDocument,
  type RangeCommit,
  RelativePath,
  type ReleaseCandidate,
  type ReleaseCheck,
  type ReleaseComparison,
  ReleaseComparisonPort,
  type ReleaseConfig,
  ReleaseConfigStore,
  releaseMembersOf,
  ReleaseReplayPort,
  RepoRoot,
  RootPackage,
  TaskName,
  type TurboComparison,
  WorkspaceStore,
} from '@systemfsoftware/release-language'
import { Effect, Option } from 'effect'
import * as Match from 'effect/Match'
import * as Result from 'effect/Result'
import * as S from 'effect/Schema'
import { ManifestVersion } from './gate-changes.schema.js'
import {
  type ChangesGated,
  type ChangesVacant,
  gateChanges,
  GateCommand,
  type GateDecisionRefusal,
} from './gate-changes.workflow.js'
import { changedPathsOf, type IntentDirs, releaseCandidatesOf, staleSurfacesOf } from './release-commits.js'

const GateRequest = Wire.wire({
  root: Wire.mint(RepoRoot),
  ref: Wire.mint(GitRef),
  changesetDir: Wire.mint(RelativePath),
  strategy: Wire.mint(S.Literals(['paths', 'turbo'])),
  task: Wire.mint(S.optional(TaskName)),
  skipLiveness: Wire.mint(S.optional(S.Boolean)),
  privatePackages: Wire.mint(S.optional(S.Array(PackageName))),
  refusePrereleases: Wire.mint(S.optional(S.Boolean)),
})

export interface GateReport {
  readonly ok: boolean
  readonly text: string
}

type GateRequestInput = S.Schema.Type<typeof GateRequest>

type GateReadError =
  | ChangeEvidenceRefusal
  | ConfigRefusal
  | MemberRefusal
  | IntentRefusal

type GateVerdict = Result.Result<ChangesVacant | ChangesGated, GateDecisionRefusal>

const CONFIG_FILE = RelativePath.make('release.jsonc')

const uniqueStrings = <A>(items: ReadonlyArray<A>): ReadonlyArray<A> =>
  items.filter((item, index) => items.indexOf(item) === index)

const BUMP_RANK: Record<Bump, number> = { none: 0, patch: 1, minor: 2, major: 3 }

const higherBump = (top: Bump | undefined, bump: Bump): Bump => {
  if (top === undefined || BUMP_RANK[bump] > BUMP_RANK[top]) return bump
  return top
}

const highestBump = (bumps: ReadonlyArray<Bump>): Bump | undefined =>
  bumps.reduce<Bump | undefined>(higherBump, undefined)

const bumpsForPackage = (
  name: PackageName,
  intents: ReadonlyArray<
    { readonly packages?: ReadonlyArray<{ readonly name: PackageName; readonly bump: Bump }> | undefined }
  >,
): ReadonlyArray<Bump> =>
  intents.flatMap((intent) => (intent.packages ?? []).filter((entry) => entry.name === name).map((entry) => entry.bump))

const isVerifiedOutcome = (outcome: ReleaseCheck['outcome']): boolean =>
  Match.value(outcome).pipe(
    Match.tag('ReleaseReplayed', (replayed) => replayed.divergent.length === 0),
    Match.tag('ReleaseUnreplayed', () => false),
    Match.exhaustive,
  )

const pendingBaseIntentsOf = (
  checks: ReadonlyArray<ReleaseCheck>,
  baseIntents: ReadonlyArray<BaseIntent>,
): ReadonlyArray<BaseIntent> => {
  const consumed = checks.filter((check) => isVerifiedOutcome(check.outcome)).flatMap((check) =>
    check.candidate.consumed
  )
  return baseIntents.filter((intent) => !consumed.includes(intent.path))
}

const droppedCandidatesOf = (
  checks: ReadonlyArray<ReleaseCheck>,
  baseIntents: ReadonlyArray<BaseIntent>,
  intents: ReadonlyArray<Intent>,
  deleted: ReadonlyArray<PackageName>,
) => {
  const pending = pendingBaseIntentsOf(checks, baseIntents)
  const names = [
    ...uniqueStrings(pending.flatMap((intent) => (intent.packages ?? []).map((entry) => entry.name))),
  ]
    .filter((name) => !deleted.includes(name))
    .sort()
  return names.flatMap((name) => {
    const owed = highestBump(bumpsForPackage(name, pending)) ?? 'none'
    const remaining = highestBump(bumpsForPackage(name, intents))
    if (BUMP_RANK[remaining ?? 'none'] >= BUMP_RANK[owed]) return []
    const carrying = pending.filter((intent) => bumpsForPackage(name, [intent]).length > 0).map((intent) => intent.path)
    return [{ package: name, pending: owed, remaining, intents: carrying }]
  })
}

const packagesNamedBy = (
  baseIntents: ReadonlyArray<BaseIntent>,
  paths: ReadonlyArray<RelativePath>,
): ReadonlyArray<PackageName> =>
  [
    ...uniqueStrings(
      baseIntents
        .filter((intent) => paths.includes(intent.path))
        .flatMap((intent) => (intent.packages ?? []).map((entry) => entry.name)),
    ),
  ].sort()

const isDivergedOutcome = (outcome: ReleaseCheck['outcome']): boolean =>
  Match.value(outcome).pipe(
    Match.tag('ReleaseReplayed', (replayed) => replayed.divergent.length > 0),
    Match.tag('ReleaseUnreplayed', () => false),
    Match.exhaustive,
  )

const versionAt = (text: string | undefined): string | undefined => {
  if (text === undefined) return undefined
  const decoded = S.decodeUnknownOption(ManifestVersion)(text)
  if (Option.isNone(decoded)) return undefined
  return decoded.value.version
}

const isManifestPath = (path: string): boolean => path === 'package.json' || path.endsWith('/package.json')

const releaseLikeOf = (
  request: GateRequestInput,
  candidate: ReleaseCandidate,
  commits: ReadonlyArray<RangeCommit>,
): Effect.Effect<boolean, GateReadError, ChangeEvidencePort> =>
  Effect.gen(function*() {
    const commit = commits.find((entry) => entry.sha === candidate.commit)
    if (commit === undefined) return true
    const manifests = commit.changes.filter((change) => isManifestPath(change.path))
    if (manifests.length === 0) return false
    const port = yield* ChangeEvidencePort
    for (const change of manifests) {
      const before = versionAt(yield* port.fileAt(request.root, candidate.parent, change.path))
      const after = versionAt(yield* port.fileAt(request.root, candidate.commit, change.path))
      if (before !== undefined && after !== undefined && before !== after) return true
      if (before === undefined && after !== undefined) return true
      if (before !== undefined && after === undefined) continue
    }
    return false
  })

const buildTask = (): TaskName => TaskName.make('build')

type Requirements =
  | ChangeEvidencePort
  | ReleaseReplayPort
  | ReleaseComparisonPort
  | ReleaseConfigStore
  | WorkspaceStore
  | ChangesetStore

interface BaseRelease {
  readonly changesetDir: RelativePath
  readonly surfaces: ReadonlyArray<string>
}

const surfacePathsOf = (versioning: ReleaseConfig['versioning']): ReadonlyArray<string> => {
  const paths = versioning.surfaces.flatMap((surface): ReadonlyArray<string> => {
    if (surface.path === undefined) return []
    return [surface.path]
  })
  if (versioning.strategy === 'surfaces') return [versioning.manifest, ...paths]
  return paths
}

const baseReleaseOf = (
  request: GateRequestInput,
  range: ChangeRange,
): Effect.Effect<BaseRelease, GateReadError, ChangeEvidencePort | ReleaseConfigStore> =>
  Effect.gen(function*() {
    const port = yield* ChangeEvidencePort
    const text = yield* port.fileAt(request.root, range.mergeBase, CONFIG_FILE)
    if (text === undefined) return { changesetDir: request.changesetDir, surfaces: [] }
    const store = yield* ReleaseConfigStore
    const config = yield* store.parseConfig(text, FsPath.make(`${range.mergeBase}:${CONFIG_FILE}`))
    return { changesetDir: config.changesetDir, surfaces: surfacePathsOf(config.versioning) }
  })

const checksOf = (
  request: GateRequestInput,
  range: ChangeRange,
  dirs: IntentDirs,
  surfaces: ReadonlyArray<string>,
  commits: ReadonlyArray<RangeCommit>,
  candidates: ReadonlyArray<ReleaseCandidate>,
): Effect.Effect<
  ReadonlyArray<ReleaseCheck>,
  GateReadError,
  ChangeEvidencePort | ReleaseReplayPort
> =>
  Effect.gen(function*() {
    const port = yield* ChangeEvidencePort
    const replay = yield* ReleaseReplayPort
    return yield* Effect.forEach(candidates, (candidate) =>
      Effect.gen(function*() {
        const outcome = yield* replay.replay(request.root, candidate)
        const releaseLike = yield* releaseLikeOf(request, candidate, commits)
        if (candidate.parent === range.mergeBase) return { candidate, outcome, staleSurfaces: [], releaseLike }
        const since = yield* port.changes(request.root, candidate.parent, range.mergeBase)
        return {
          candidate,
          outcome,
          staleSurfaces: staleSurfacesOf(since.map((change) => change.path), dirs, surfaces),
          releaseLike,
        }
      }))
  })

const baseIntentsOf = (
  request: GateRequestInput,
  range: ChangeRange,
  paths: ReadonlyArray<RelativePath>,
): Effect.Effect<ReadonlyArray<BaseIntent>, GateReadError, ChangeEvidencePort> =>
  Effect.gen(function*() {
    const port = yield* ChangeEvidencePort
    return yield* Effect.forEach(paths, (path) =>
      Effect.map(port.fileAt(request.root, range.mergeBase, path), (text): BaseIntent => {
        if (text === undefined) {
          return { path }
        }
        const intent = parseIntentDocument(path, text)
        if (intent === undefined) {
          return { path }
        }
        return { path, packages: intent.packages }
      }))
  })

const owedAtBaseOf = (
  dirs: IntentDirs,
  atBase: ReadonlyArray<RelativePath>,
  touchedAtBase: ReadonlyArray<RelativePath>,
): ReadonlyArray<RelativePath> => {
  if (dirs.base === dirs.head) return touchedAtBase
  return atBase
}

const turboWhenNeeded = (
  request: GateRequestInput,
  range: ChangeRange,
  featureOwned: boolean,
): Effect.Effect<TurboComparison | undefined, GateReadError, ChangeEvidencePort> =>
  Effect.gen(function*() {
    if (request.strategy !== 'turbo' || !featureOwned) return undefined
    const port = yield* ChangeEvidencePort
    return yield* port.turbo(request.root, range, request.task ?? buildTask())
  })

const prereleasesOnBaseOf = (
  request: GateRequestInput,
  workspace: WorkspaceStore,
  members: ReadonlyArray<Member>,
) =>
  Effect.gen(function*() {
    if (request.refusePrereleases !== true) return []
    const file = yield* workspace.readFileFromRoot(RelativePath.make('package.json'))
    const root = yield* S.decodeUnknownEffect(RootPackage)(file.text).pipe(Effect.orDie)
    const versioned = [...members.map((member) => ({ name: member.name, version: member.manifest.version })), root]
    return versioned.flatMap(({ name, version }) => {
      if (name === undefined || version === undefined || !isPrerelease(version)) return []
      return [`${name}@${version}`]
    })
  })

const read = (request: GateRequestInput): Effect.Effect<GateCommand, GateReadError, Requirements> =>
  Effect.gen(function*() {
    const port = yield* ChangeEvidencePort
    const range = yield* port.range(request.root, request.ref)
    if (request.strategy === 'paths') yield* port.refuseUnderTurbo(request.root, range)
    const commits = yield* port.commits(request.root, range)
    const baseRelease = yield* baseReleaseOf(request, range)
    const dirs: IntentDirs = { base: baseRelease.changesetDir, head: request.changesetDir }
    const atBase = (yield* port.filesIn(request.root, range.mergeBase, dirs.base)).filter((path) =>
      isIntentPath(dirs.base, path)
    )
    const checks = yield* checksOf(
      request,
      range,
      dirs,
      baseRelease.surfaces,
      commits,
      releaseCandidatesOf(commits, atBase, dirs),
    )
    const net = yield* port.changes(request.root, range.mergeBase, range.head)
    const touchedAtBase = net.map((change) => change.path).filter((path) => atBase.includes(path))
    const baseIntents = yield* baseIntentsOf(request, range, owedAtBaseOf(dirs, atBase, touchedAtBase))
    const workspace = yield* WorkspaceStore
    const store = yield* ChangesetStore
    const members = yield* Effect.fromResult(
      releaseMembersOf(yield* workspace.listMembers(), request.privatePackages ?? []),
    )
    const intents: ReadonlyArray<Intent> = yield* Effect.forEach(
      yield* store.listIntents(),
      (path) => store.readIntent(path),
    )
    const changed = changedPathsOf(commits, checks, net.map((change) => change.path), members)
    const turbo = yield* turboWhenNeeded(request, range, changed.some((change) => !change.released))
    const deleted = yield* port.deletedMembers(request.root, range)
    const dropped = droppedCandidatesOf(checks, baseIntents, intents, deleted)
    const revertConsumers = checks.filter((check) =>
      !check.releaseLike && !check.candidate.intentOnly && isDivergedOutcome(check.outcome)
    )
    const waiverPackages = [
      ...uniqueStrings([
        ...dropped.map((entry) => entry.package),
        ...revertConsumers.flatMap((check) => packagesNamedBy(baseIntents, check.candidate.consumed)),
      ]),
    ].sort()
    const comparison = yield* ReleaseComparisonPort
    const waivers = yield* Effect.forEach(waiverPackages, (name): Effect.Effect<
      PackageWaiverEvidence | undefined,
      GateReadError,
      never
    > =>
      Effect.gen(function*() {
        const member = members.find((candidate) => candidate.name === name)
        if (member === undefined) return undefined
        const version = member.manifest.version
        if (isPrerelease(version)) {
          return { package: name, version, prerelease: true }
        }
        const result: ReleaseComparison = yield* comparison.compare(request.root, range.head, member, members)
        return { package: name, version, prerelease: false, comparison: result }
      })).pipe(Effect.map((entries) => entries.filter((entry): entry is PackageWaiverEvidence => entry !== undefined)))
    return GateCommand.make({
      members,
      deleted,
      intents,
      baseIntents,
      checks,
      changed,
      turbo,
      skipLiveness: request.skipLiveness,
      prereleasesOnBase: yield* prereleasesOnBaseOf(request, workspace, members),
      waivers,
    })
  })

const missingGuidance = (missing: ReadonlyArray<string>): string =>
  [
    `This change moves ${missing.length} publishable package(s) that no intent names: ${missing.join(', ')}`,
    '',
    'Add a `.changeset/<slug>.md` naming each one — the frontmatter is the intent:',
    '',
    '  ---',
    missing.map((name) => `  "${name}": patch`).join('\n'),
    '  ---',
    '',
    '  <one line saying what changed for a consumer>',
    '',
    'Bumps are none | patch | minor | major. `none` records a touch that releases nothing;',
    'a devDependency-only or script-only bump is the canonical `none` class.',
  ].join('\n')

const remainingText = (remaining: string | undefined): string => {
  if (remaining === undefined) return 'no live intent names it'
  return `live intents carry only ${remaining}`
}

const waiverText = (reason: string | undefined): string => {
  if (reason === undefined) return ''
  return ` — cannot waive: ${reason}`
}

const refused = (text: string): GateReport => ({ ok: false, text })

const refusalReport = (refusal: GateDecisionRefusal): GateReport =>
  Match.value(refusal).pipe(
    Match.tag('GateReleaseUnreplayable', (unreplayable) =>
      refused(
        `changeset gate: release commit ${unreplayable.commit} deletes intents but the bump cannot replay it: ${unreplayable.reason}`,
      )),
    Match.tag('GateReleaseDiverged', (diverged) =>
      refused(
        [
          `changeset gate: release commit ${diverged.commit} is not what the bump writes from its parent and the intents it consumed.`,
          'These paths differ from the replayed release:',
          ...diverged.paths.map((path) => `  ${path}`),
          'Regenerate the release commit with `version-management bump`, or move other edits into their own commit.',
        ].join('\n'),
      )),
    Match.tag('GateReleaseStale', (stale) =>
      refused(
        [
          `changeset gate: release commit ${stale.commit} was cut from an older base, and the base has since changed:`,
          ...stale.paths.map((path) => `  ${path}`),
          'Regenerate the release from the current base.',
        ].join('\n'),
      )),
    Match.tag('GateBaseIntentMalformed', (malformed) =>
      refused(
        `changeset gate: ${malformed.path} is changed or deleted here, but it does not parse at the merge base, so the release it carried cannot be checked`,
      )),
    Match.tag('GateReleaseDropped', (dropped) =>
      refused(
        [
          'changeset gate: this change drops releases that intents at the merge base owe, without a release commit consuming them:',
          ...dropped.dropped.map((entry) =>
            `  ${entry.package}: ${entry.pending} owed by ${entry.intents.join(', ')}; ${
              remainingText(entry.remaining)
            }${waiverText(entry.reason)}`
          ),
          'Restore the intent, or carry the same or a higher bump in a live intent.',
        ].join('\n'),
      )),
    Match.tag(
      'GateUnknownPackage',
      (unknown) =>
        refused(`${unknown.path} names non-member package "${unknown.package}" — no workspace package has that name`),
    ),
    Match.tag('GateIntentMissing', (missing) => refused(missingGuidance(missing.packages))),
    Match.tag('GatePrereleaseOnBase', (prerelease) =>
      refused(
        [
          'changeset gate: this change puts prerelease versions on the base branch:',
          ...prerelease.packages.map((entry) => `  ${entry}`),
          'Land a beta with `github-release-management beta land` instead of merging the beta branch.',
        ].join('\n'),
      )),
    Match.exhaustive,
  )

const listLine = (label: string, names: ReadonlyArray<string>): string => {
  if (names.length === 0) return ''
  return `\nchangeset gate: ${names.length} ${label} — ${names.join(', ')}`
}

const decisionReport = (decision: ChangesVacant | ChangesGated): GateReport =>
  Match.value(decision).pipe(
    Match.tag('ChangesVacant', (vacant): GateReport => ({
      ok: true,
      text: `changeset gate: no publishable package changed (${vacant.members.length} member(s))${
        listLine('package(s) released by a verified release commit', vacant.released)
      }${listLine('package(s) deleted, nothing left to release', vacant.deleted)}`,
    })),
    Match.tag('ChangesGated', (gated): GateReport => ({
      ok: true,
      text: `changeset gate: ${gated.touched.length} publishable package(s) changed, each accounted for — ${
        gated.touched.join(', ')
      }${listLine('package(s) released by a verified release commit', gated.released)}${
        listLine('package(s) deleted, nothing left to release', gated.deleted)
      }`,
    })),
    Match.exhaustive,
  )

const reportOf = (outcome: GateVerdict): GateReport =>
  Result.match(outcome, { onFailure: refusalReport, onSuccess: decisionReport })

export const gateChangesCell: Cell.Cell<GateRequestInput, GateReport, GateReadError, Requirements> = Cell.layer({
  read,
  decide: gateChanges,
  write: (outcome: GateVerdict) => Effect.succeed(reportOf(outcome)),
})
