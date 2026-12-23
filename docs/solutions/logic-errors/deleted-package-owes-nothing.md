---
title: A deleted package still owed its dropped release
date: 2026-12-23
category: logic-errors
module: gateChanges
problem_type: logic_error
component: release
severity: high
symptoms:
  - A pull request that deletes a workspace package and its changeset is refused for dropping that package's release
  - The gate lists a deleted package while also demanding a live intent for it
tags:
  - changesets
  - change-intent
  - gate
  - deletion
---

# A deleted package still owed its dropped release

## What was wrong

The wrong assumption was that every package named by a merge-base intent
still owes a release once the same change deletes that package from the
workspace. A package absent at the head publishes nothing, so naming it in a
dropped-release refusal contradicts the gate's own report that the package was
deleted.

A second wrong assumption was that a merge-base manifest path disappearing at
the head means the package was deleted. A package whose directory moved is
still a workspace member at the head, so stale deletion evidence must not hide
its release obligation. `@systemfsoftware/process-adapter`'s exported `deletedAt`
infers deletion from a vanished base manifest path, while `deletedOf` in the
`gateChanges` workflow of `@systemfsoftware/changeset-engine` filters those
names to packages absent from the head members.

How to spot it: a refusal names a package absent from the head workspace, the
report lists a package still present in the head workspace as deleted, or a
directory move silently drops an owed release.

## What would have caught it

A case that deletes a package together with the merge-base intent naming it,
and a split case where one dropped intent names both a deleted and a living
package. The deleted package must disappear from dropped-release accounting,
while the living package is still owed. A case deleting an unrelated package
while dropping a living package's intent must still refuse for the living
package. A case where a package remains a member while stale deletion evidence
names it must refuse its dropped release and never list it as deleted.

## Invariants

1. **Membership at the head decides deletion.** A package present at the head is
   never deleted, whatever stale evidence says, and only packages present at the
   head enter dropped-release accounting.
2. **Filtering the obligation does not relax the workspace check.** A live
   intent naming a deleted package remains a non-member refusal, and living
   packages still need their own intents.
