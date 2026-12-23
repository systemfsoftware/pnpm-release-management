import { Cell } from '@systemfsoftware/effect-cell-types'
import {
  BETA_BRANCH,
  BETA_LAND_BRANCH,
  BETA_SYNC_BRANCH,
  type BetaRefusal,
  BranchPort,
  ForgePort,
  GitPort,
  type GitRef,
  isPrerelease,
  ledgerPathOf,
  type MemberRefusal,
  type PackageName,
  PackageVersion,
  PrTitle,
  type PullRequestNumber,
  type PullRequestRefusal,
  RelativePath,
  type RemoteName,
  RootPackage,
  SurfaceStore,
  type TagRefusal,
  type VersionRefusal,
  type VersionSurface,
  WorkspaceStore,
} from '@systemfsoftware/release-language'
import { Effect, Equal } from 'effect'
import * as Match from 'effect/Match'
import * as Record from 'effect/Record'
import * as Result from 'effect/Result'
import * as S from 'effect/Schema'
import { latestTrailerOf, ledgerUnionOf, trailerOf } from './beta-record.js'
import { betaStep, BetaStepCommand, type BetaStepDecision } from './beta-step.workflow.js'
import { ManifestFields } from './beta.schema.js'
import { compareVersions } from './legacy.js'

export interface BetaRequest {
  readonly base: GitRef
  readonly remote: RemoteName
  readonly changesetDir: RelativePath
  readonly surfaces: ReadonlyArray<VersionSurface>
}

export interface BetaLanded {
  readonly number: PullRequestNumber
  readonly opened: boolean
}

export interface BetaSynced extends BetaLanded {
  readonly base: GitRef
  readonly kept: ReadonlyArray<string>
}

export type BetaError = BetaRefusal | MemberRefusal | VersionRefusal

interface Versioned {
  readonly name: PackageName | undefined
  readonly dir: string
  readonly version: PackageVersion
}

const inDir = (dir: string, file: string): RelativePath => {
  if (dir === '') return RelativePath.make(file)
  return RelativePath.make(`${dir}/${file}`)
}

const upstreamOf = (request: BetaRequest): string => `${request.remote}/${request.base}`

const WORK_BRANCHES = { sync: BETA_SYNC_BRANCH, land: BETA_LAND_BRANCH } as const

const manifestVersionOf = (text: string | undefined) =>
  Effect.gen(function*() {
    if (text === undefined) return undefined
    const manifest = yield* S.decodeUnknownEffect(RootPackage)(text).pipe(Effect.orDie)
    return manifest.version
  })

const versionedPackages = Effect.gen(function*() {
  const workspace = yield* WorkspaceStore
  const members = yield* workspace.listMembers()
  const file = yield* workspace.readFileFromRoot(RelativePath.make('package.json'))
  const root = yield* S.decodeUnknownEffect(RootPackage)(file.text).pipe(Effect.orDie)
  const listed = members.map((member): Versioned => ({
    name: member.name,
    dir: member.dir,
    version: member.manifest.version,
  }))
  if (root.version === undefined) return listed
  return [...listed, { name: root.name, dir: '', version: root.version }]
})

const writeSurfaces = (request: BetaRequest, pkg: Versioned, version: PackageVersion) =>
  Effect.gen(function*() {
    const surfaces = yield* SurfaceStore
    for (const surface of request.surfaces) {
      if (surface.package !== pkg.name || surface.path === undefined) continue
      yield* surfaces.writeSurface(surface.path, surface, version)
    }
  })

const writeVersion = (request: BetaRequest, pkg: Versioned, version: PackageVersion) =>
  Effect.gen(function*() {
    const surfaces = yield* SurfaceStore
    const manifest = inDir(pkg.dir, 'package.json')
    yield* surfaces.writeSurface(manifest, { kind: 'json', path: manifest }, version)
    yield* writeSurfaces(request, pkg, version)
  })

const fieldsBesidesVersion = (text: string) =>
  Effect.map(
    S.decodeUnknownEffect(ManifestFields)(text).pipe(Effect.orDie),
    (fields) => Record.remove(fields, 'version'),
  )

const sameBesidesVersion = (left: string, right: string) =>
  Effect.map(
    Effect.all([fieldsBesidesVersion(left), fieldsBesidesVersion(right)]),
    ([first, second]) => Equal.equals(first, second),
  )

const restoreManifest = (request: BetaRequest, pkg: Versioned, mergeBase: string) =>
  Effect.gen(function*() {
    const branch = yield* BranchPort
    const manifest = inDir(pkg.dir, 'package.json')
    const released = yield* branch.fileAt(mergeBase, manifest)
    const version = (yield* manifestVersionOf(released)) ?? releaseCoreOf(pkg.version)
    const current = yield* branch.fileAt('HEAD', manifest)
    const untouched = released !== undefined && current !== undefined &&
      (yield* sameBesidesVersion(released, current))
    if (!untouched) return yield* writeVersion(request, pkg, version)
    yield* branch.restoreFile(mergeBase, manifest)
    yield* writeSurfaces(request, pkg, version)
  })

const releaseCoreOf = (version: PackageVersion): PackageVersion => {
  if (!isPrerelease(version)) return version
  return PackageVersion.make(version.slice(0, version.indexOf('-')))
}

const restoreVersionOutput = (request: BetaRequest, original: string) =>
  Effect.gen(function*() {
    const branch = yield* BranchPort
    const mergeBase = yield* branch.mergeBase('HEAD', upstreamOf(request))
    for (const pkg of yield* versionedPackages) {
      yield* restoreManifest(request, pkg, mergeBase)
      yield* branch.restoreFile(mergeBase, inDir(pkg.dir, 'CHANGELOG.md'))
    }
    yield* branch.restoreFile(mergeBase, ledgerPathOf(request.changesetDir))
    yield* branch.commitAll(`chore(beta): restore version output\n\n${trailerOf('Restored', original)}`)
  })

const mergeBaseBranch = (request: BetaRequest) =>
  Effect.gen(function*() {
    const branch = yield* BranchPort
    const [first, ...rest] = yield* branch.mergeReturningConflicts(
      upstreamOf(request),
      `chore(beta): merge ${request.base}`,
    )
    if (first === undefined) return
    return yield* Effect.fail<BetaRefusal>({ _tag: 'BetaMergeConflict', paths: [first, ...rest] })
  })

interface Stepped {
  readonly original: string
  readonly republish: boolean
}

const readStep = (input: { readonly action: 'sync' | 'land'; readonly request: BetaRequest }) =>
  Effect.gen(function*() {
    const branch = yield* BranchPort
    const { request } = input
    yield* branch.fetch(request.remote, request.base)
    const messages = yield* branch.firstParentMessagesNewestFirst(upstreamOf(request))
    return BetaStepCommand.make({
      action: input.action,
      branch: yield* branch.currentBranch(),
      betaBranch: BETA_BRANCH,
      workBranch: WORK_BRANCHES[input.action],
      dirty: yield* branch.dirtyPaths(),
      mergeUnfinished: yield* branch.mergeUnfinished(),
      latest: latestTrailerOf(messages),
    })
  })

const prepare = (request: BetaRequest, action: 'sync' | 'land', decision: BetaStepDecision) =>
  Effect.gen(function*() {
    const branch = yield* BranchPort
    return yield* Match.value(decision).pipe(
      Match.tag('BetaStart', () =>
        Effect.gen(function*() {
          const original = yield* branch.revision('HEAD')
          yield* branch.startBranch(WORK_BRANCHES[action])
          yield* restoreVersionOutput(request, original)
          yield* mergeBaseBranch(request)
          return { original, republish: false }
        })),
      Match.tag('BetaResume', (resume) =>
        Effect.as(mergeBaseBranch(request), { original: resume.original, republish: false })),
      Match.tag('BetaRepublish', (done) =>
        Effect.succeed({ original: done.original, republish: true })),
      Match.exhaustive,
    )
  })

const stepCell = Cell.layer({
  read: readStep,
  decide: betaStep,
  write: (outcome) =>
    Effect.gen(function*() {
      if (Result.isFailure(outcome)) return yield* Effect.fail(outcome.failure)
      return outcome.success
    }),
})

const stepped = (action: 'sync' | 'land', request: BetaRequest) =>
  Effect.gen(function*() {
    const decision = yield* Cell.run(stepCell, { action, request })
    const prepared: Stepped = yield* prepare(request, action, decision)
    return prepared
  })

const keepHigherBetaVersions = (request: BetaRequest, original: string) =>
  Effect.gen(function*() {
    const branch = yield* BranchPort
    const kept: Array<string> = []
    for (const pkg of yield* versionedPackages) {
      const manifest = inDir(pkg.dir, 'package.json')
      const beta = yield* manifestVersionOf(yield* branch.fileAt(original, manifest))
      const base = yield* manifestVersionOf(yield* branch.fileAt(upstreamOf(request), manifest))
      if (beta === undefined || (base !== undefined && compareVersions(beta, base) <= 0)) continue
      yield* writeVersion(request, pkg, beta)
      yield* branch.restoreFile(original, inDir(pkg.dir, 'CHANGELOG.md'))
      kept.push(`${pkg.name ?? pkg.dir}@${beta}`)
    }
    return kept
  })

interface Proposal {
  readonly head: GitRef
  readonly into: GitRef
  readonly title: PrTitle
  readonly body: string
}

const propose = (request: BetaRequest, proposal: Proposal) =>
  Effect.gen(function*() {
    const branch = yield* BranchPort
    const git = yield* GitPort
    const forge = yield* ForgePort
    const { head, into, title, body } = proposal
    yield* branch.pushBranch(request.remote, head)
    const slug = yield* git.repoSlug()
    const existing = yield* forge.openPullRequest(slug, head)
    return yield* Match.value(existing).pipe(
      Match.tag('PullRequestFound', (found) =>
        Effect.as(
          forge.updatePullRequest(slug, found.number, title, body, []),
          { number: found.number, opened: false } satisfies BetaLanded,
        )),
      Match.orElse(() =>
        Effect.map(
          forge.createPullRequest(slug, into, head, title, body, []),
          (number): BetaLanded => ({ number, opened: true }),
        )
      ),
    )
  })

const syncProposal = (base: GitRef): Proposal => ({
  head: BETA_SYNC_BRANCH,
  into: BETA_BRANCH,
  title: PrTitle.make(`chore(release): sync beta with ${base}`),
  body:
    `Merges \`${base}\` into \`${BETA_BRANCH}\` and keeps the higher version of each package. Merge it with a merge ` +
    `commit: a squash drops \`${base}\` from the beta branch's history.`,
})

export const betaSync = (
  request: BetaRequest,
): Effect.Effect<
  BetaSynced,
  BetaError | PullRequestRefusal | TagRefusal,
  BranchPort | WorkspaceStore | SurfaceStore | GitPort | ForgePort
> =>
  Effect.gen(function*() {
    const branch = yield* BranchPort
    const { original, republish } = yield* stepped('sync', request)
    let kept: ReadonlyArray<string> = []
    if (!republish) {
      kept = yield* keepHigherBetaVersions(request, original)
      const ledger = ledgerPathOf(request.changesetDir)
      const union = ledgerUnionOf(
        yield* branch.fileAt(upstreamOf(request), ledger),
        yield* branch.fileAt(original, ledger),
      )
      if (union !== undefined) yield* branch.writeFile(ledger, union)
      yield* branch.commitAll(`chore(beta): sync with ${request.base}\n\n${trailerOf('Synced', original)}`)
    }
    const proposed = yield* propose(request, syncProposal(request.base))
    yield* branch.switchTo(BETA_BRANCH)
    return { ...proposed, base: request.base, kept }
  })

const LAND_TITLE = PrTitle.make('chore(release): land beta')

const landProposal = (base: GitRef): Proposal => ({
  head: BETA_LAND_BRANCH,
  into: base,
  title: LAND_TITLE,
  body:
    `The beta branch's source changes and change intents, without its prerelease version output, merged with \`${base}\`.`,
})

export const betaLand = (
  request: BetaRequest,
): Effect.Effect<
  BetaLanded,
  BetaError | PullRequestRefusal | TagRefusal,
  BranchPort | WorkspaceStore | SurfaceStore | GitPort | ForgePort
> =>
  Effect.gen(function*() {
    const branch = yield* BranchPort
    const { original, republish } = yield* stepped('land', request)
    if (!republish) {
      yield* branch.squashOnto(upstreamOf(request), `${LAND_TITLE}\n\n${trailerOf('Landed', original)}`)
    }
    const landed = yield* propose(request, landProposal(request.base))
    yield* branch.switchTo(BETA_BRANCH)
    return landed
  })
