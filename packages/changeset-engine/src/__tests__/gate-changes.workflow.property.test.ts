import { it } from '@effect/vitest'
import {
  type BaseIntent,
  type Bump,
  type Intent,
  IntentSummary,
  type Member,
  PackageName,
  PackageVersion,
  RelativePath,
} from '@systemfsoftware/release-language'
import { Effect } from 'effect'
import * as Match from 'effect/Match'
import * as Result from 'effect/Result'
import * as fc from 'effect/testing/FastCheck'
import { gateChanges, GateCommand } from '../gate-changes.workflow.js'

const PACKAGES = ['a', 'b', 'c'] as const
const SLUGS = ['w', 'x', 'y', 'z'] as const
const RANK: Record<Bump, number> = { none: 0, patch: 1, minor: 2, major: 3 }

const bumpArb = fc.constantFrom<Bump>('none', 'patch', 'minor', 'major')
const positiveBumpArb = fc.constantFrom<Bump>('patch', 'minor', 'major')

const entriesArb = fc.dictionary(fc.constantFrom(...PACKAGES), bumpArb, { minKeys: 1, maxKeys: 3 })
const intentsArb = fc.dictionary(fc.constantFrom(...SLUGS), entriesArb, { maxKeys: 3 })

type Intents = Readonly<Record<string, Readonly<Record<string, Bump>>>>

const memberFromName = (name: string, publishable = true): Member => ({
  name: PackageName.make(name),
  dir: RelativePath.make(`packages/${name}`),
  manifest: { name: PackageName.make(name), version: PackageVersion.make('1.0.0') },
  publishable,
})

const intentPathOf = (slug: string) => RelativePath.make(`.changeset/${slug}.md`)

const entriesOf = (entries: Readonly<Record<string, Bump>>) =>
  Object.entries(entries).map(([name, bump]) => ({ name: PackageName.make(name), bump }))

const baseIntentsOf = (intents: Intents): ReadonlyArray<BaseIntent> =>
  Object.entries(intents).map(([slug, entries]) => ({
    path: intentPathOf(slug),
    packages: entriesOf(entries),
  }))

const liveIntentsOf = (intents: Intents): ReadonlyArray<Intent> =>
  Object.entries(intents).map(([slug, entries]) => ({
    path: intentPathOf(slug),
    packages: entriesOf(entries),
    summary: IntentSummary.make('A change.'),
  }))

const commandOf = (
  before: Intents,
  after: Intents,
  deleted: ReadonlyArray<string>,
  members: ReadonlyArray<string> = PACKAGES.filter((name) => !deleted.includes(name)),
): GateCommand =>
  GateCommand.make({
    members: members.map((name) => memberFromName(name)),
    deleted: deleted.map((name) => PackageName.make(name)),
    intents: liveIntentsOf(after),
    baseIntents: baseIntentsOf(before),
    checks: [],
    changed: [],
  })

const highestOf = (intents: Intents, name: string): number =>
  Math.max(
    0,
    ...Object.values(intents).flatMap((entries) => {
      const bump = entries[name]
      if (bump === undefined) return []
      return [RANK[bump]]
    }),
  )

const conserved = (before: Intents, after: Intents): boolean =>
  PACKAGES.every((name) => highestOf(before, name) <= highestOf(after, name))

const distinctPairArb = fc.tuple(fc.constantFrom(...PACKAGES), fc.constantFrom(...PACKAGES)).filter(
  ([removed, living]) => removed !== living,
)

it.effect.prop(
  '∀intentEdits_GatePasses_=EveryPackageKeepsItsHighestOwedBump',
  [intentsArb, intentsArb],
  ([before, after]) => {
    const outcome = gateChanges(commandOf(before, after, []))
    if (conserved(before, after)) return Effect.succeed(Result.isSuccess(outcome))
    return Effect.succeed(
      Result.match(outcome, {
        onSuccess: () => false,
        onFailure: (refusal) =>
          Match.value(refusal).pipe(
            Match.tag('GateReleaseDropped', () => true),
            Match.orElse(() => false),
          ),
      }),
    )
  },
)

it.effect.prop(
  '∀deletedPackage_DroppedIntent_=GatePassesAndNamesDeleted',
  [fc.constantFrom(...PACKAGES), positiveBumpArb],
  ([removed, bump]) => {
    const before: Intents = { w: { [removed]: bump } }
    const outcome = gateChanges(commandOf(before, {}, [removed]))
    return Effect.succeed(
      Result.match(outcome, {
        onSuccess: (decision) => decision.deleted.includes(PackageName.make(removed)),
        onFailure: () => false,
      }),
    )
  },
)

it.effect.prop(
  '∀deletedPackage_LivingDroppedIntent_=GateRefusesOnlyLiving',
  [distinctPairArb, positiveBumpArb, positiveBumpArb],
  ([[removed, living], removedBump, livingBump]) => {
    const before: Intents = {
      w: { [removed]: removedBump },
      x: { [living]: livingBump },
    }
    const outcome = gateChanges(commandOf(before, {}, [removed]))
    return Effect.succeed(
      Result.match(outcome, {
        onSuccess: () => false,
        onFailure: (refusal) =>
          Match.value(refusal).pipe(
            Match.tag('GateReleaseDropped', (dropped) =>
              dropped.dropped.length === 1 &&
              dropped.dropped.every((entry) =>
                entry.package === PackageName.make(living) && entry.pending === livingBump
              )),
            Match.orElse(() => false),
          ),
      }),
    )
  },
)

it.effect.prop(
  '∀mixedIntent_DeletedAndLiving_=GateRefusesOnlyLiving',
  [distinctPairArb, positiveBumpArb, positiveBumpArb],
  ([[removed, living], removedBump, livingBump]) => {
    const before: Intents = { w: { [removed]: removedBump, [living]: livingBump } }
    const outcome = gateChanges(commandOf(before, {}, [removed]))
    return Effect.succeed(
      Result.match(outcome, {
        onSuccess: () => false,
        onFailure: (refusal) =>
          Match.value(refusal).pipe(
            Match.tag('GateReleaseDropped', (dropped) =>
              dropped.dropped.length === 1 &&
              dropped.dropped.every((entry) =>
                entry.package === PackageName.make(living) && entry.pending === livingBump
              )),
            Match.orElse(() => false),
          ),
      }),
    )
  },
)

it.effect.prop(
  '∀movedPackage_MemberButNamedDeleted_=RefusedAndNotListedDeleted',
  [fc.constantFrom(...PACKAGES), positiveBumpArb],
  ([moved, bump]) => {
    const name = PackageName.make(moved)
    const owed: Intents = { w: { [moved]: bump } }
    const dropped = gateChanges(commandOf(owed, {}, [moved], PACKAGES))
    const kept = gateChanges(commandOf(owed, owed, [moved], PACKAGES))
    const refusedDropped = Result.match(dropped, {
      onSuccess: () => false,
      onFailure: (refusal) =>
        Match.value(refusal).pipe(
          Match.tag('GateReleaseDropped', (release) =>
            release.dropped.some((entry) => entry.package === name && entry.pending === bump)),
          Match.orElse(() =>
            false
          ),
        ),
    })
    const notListedDeleted = Result.match(kept, {
      onSuccess: (decision) => !decision.deleted.includes(name),
      onFailure: () => false,
    })
    return Effect.succeed(refusedDropped && notListedDeleted)
  },
)

it.effect.prop(
  '∀deletedPackage_LiveIntent_=GateRefusesNonMember',
  [fc.constantFrom(...PACKAGES), bumpArb],
  ([removed, bump]) => {
    const live: Intents = { [`live-${removed}`]: { [removed]: bump } }
    const outcome = gateChanges(commandOf({}, live, [removed]))
    return Effect.succeed(
      Result.match(outcome, {
        onSuccess: () => false,
        onFailure: (refusal) =>
          Match.value(refusal).pipe(
            Match.tag('GateUnknownPackage', (unknown) => unknown.package === PackageName.make(removed)),
            Match.orElse(() => false),
          ),
      }),
    )
  },
)
