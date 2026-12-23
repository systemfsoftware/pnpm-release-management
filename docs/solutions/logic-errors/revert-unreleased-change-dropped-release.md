---
title: Reverting an unreleased change was refused as a dropped release
date: 2026-12-23
category: logic-errors
module: gateChanges, ReleaseComparisonLive
problem_type: logic_error
component: release
severity: high
symptoms:
  - A revert of a merged change that was never released fails the changeset check
  - The single-commit revert is read as a release commit whose bump output diverged
  - The split revert is refused as dropping the merge-base intent's release
tags:
  - changesets
  - revert
  - gate
  - release
---

# Reverting an unreleased change was refused as a dropped release

## Wrong assumption

The gate treated the tree at the merge base as the baseline for what a package
owes. A revert restores an older published state, not the merge base, so a
commit that deletes a merge-base intent looked like a stolen or failed release
even when the package at `HEAD` was byte-for-byte what its current version
already published. The same shape rule also assumed a release commit is the
only commit that consumes an intent, and a per-package drop is only valid when
the live intents carry the same bump.

## How to spot it

- A commit deletes an intent present at the merge base but changes no member
  version and does not reproduce the bump output; it is restoring a tagged
  tree, not cutting a release.
- The refusal says an intent was dropped or a release commit diverged, yet the
  package version has a reachable tag whose contents match the working tree.
- The same revert passes or fails differently when split into source and
  intent commits: the decision is reading commit shape instead of published
  identity.

## What would have caught it

Compare the package at `HEAD` with the tree at the tag for its current version,
not with the merge-base tree. The comparison must resolve dependency
specifiers (`catalog:` and `workspace:`) at both commits, ignore the
release-written `CHANGELOG.md` and `devDependencies`, and include outside files
that enter the tarball (a root license when the package has none). Require the
version to be non-prerelease, the tag reachable, and all surviving or other
dropped intents to owe no more than the live intents carry.

## Shared build inputs

A further wrong assumption treated the package's own files, resolved runtime
ranges and outside licence as the whole published identity. A shared build
config, a bundled devDependency, or a private workspace package that ends up in
`dist` can change published output without changing any of those. How to spot
it: a commit changes a path outside the package and adds an intent that owes a
bump, while a later commit deletes only that intent and leaves the shared
change. The rule is to require the adding change itself to be undone: find the
first-parent commits that added or modified the dropped intent, then compare
`HEAD` with the parent of the earliest such commit on every path those commits
changed (absence matches absence). Missing history refuses. That needs no build
and no knowledge of which files feed a bundle; a path edited later makes it
refuse, which is the safe direction.

## Deleted packages

A second wrong assumption treated every package named by a merge-base intent
as still owing a release even after the same change deleted the package from
the workspace. A member absent at `HEAD` publishes nothing, so its name owes
nothing; the report already calls it a deleted package. How to spot it: a
refusal names a package absent from the head workspace, or the report lists
deleted packages while the gate still refuses their changesets. The rule is to
drop only the deleted names from the owed set: a changeset naming both a
deleted and a living package still owes the living one, and a live changeset
naming a deleted package remains a non-member refusal.

## Architectural invariants

1. **Release debt is measured against the published tag.** The question is
   whether `HEAD` publishes something different from the last release, not
   whether it differs from the merge base.
2. **Identity includes resolved inputs.** A manifest is not identical when a
   catalog or workspace specifier resolves to a different runtime range, and a
   tarball is not identical when an outside file reaches it.
3. **A waiver is narrower than a pass.** Every condition is fail-closed and
   names itself when it cannot be decided; real release commits still take the
   replay path.
4. **A dropped intent was added by a change that is undone.** Comparing the
   package against its tag cannot see every build input; checking the commits
   that introduced the dropped intent against their earliest parent covers
   paths outside the package without building anything.
