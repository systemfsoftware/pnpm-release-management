---
title: A single-package root enumerated as zero members
date: 2026-11-28
category: logic-errors
module: workspace-adapter
problem_type: logic_error
component: service_layer
symptoms:
  - "The changeset check refuses every intent with `names non-member package` in a repository whose only package.json is at its root"
  - "Every member list is empty although the root manifest is named and not private"
  - "A change under `src/` moves no package, so the gate never asks for an intent"
root_cause: missing_validation
resolution_type: code_fix
severity: high
tags: [topology, member-enumeration, single-package, relative-path, release]
---

## Problem

`WorkspaceStoreLive.listMembers` drops the recursive listing's root-importer row unconditionally: the row whose path relative to the repository root is empty, because `RelativePath` refuses the empty string. That rule was written for a workspace, where the root manifest is private tooling and the row is not a package. A repository whose only package is its root has the same row and no other, so enumeration returns zero members. The gate then classes the intent's package name as a non-member (`GateUnknownPackage`), and no publishable change can ever move.

Topology was implicit: the enumeration treated "root row" and "not a member" as the same fact, so a single-package repository was indistinguishable from a workspace that matched nothing.

## Symptoms

- `.changeset/<file>.md names non-member package "<name>" — no workspace package has that name` on every intent.
- `changeset check` reports `no publishable package changed (0 member(s))` after a real source change.
- The release plan's cycle is empty, so a tag or publish never happens.

## What Didn't Work

- **Inferring topology from the member count.** Zero members after filtering is also the honest result for a workspace whose `packages` globs match nothing; promoting the root in that case would release a private root as a package.
- **Widening `RelativePath` to admit `''`.** The brand exists to keep "no directory" out of every consumer. The empty string is not a member directory and must not become constructible.
- **Treating the root row as malformed tool output.** The listing is correct; the consumer drew the wrong conclusion from it.

## Solution

The topology is read from the `packages` key of `pnpm-workspace.yaml`: a line whose key is `packages`, quoted or spelled as an explicit key, makes a workspace. Workspace membership still comes from pnpm's recursive listing.

- **Workspace** (`packages` present): the previous path is unchanged. The recursive listing is filtered to non-empty relative directories.
- **Single package** (`packages` absent, including no workspace file): the root manifest is read directly. It is the one member when it names a package and is not `private: true`. Its `Member.dir` is `.`, a value `RelativePath` accepts and that `path.join` resolves to the repository root. A private or unnamed root yields no members.

Every consumer of `Member.dir` then needs the root to join as a prefix of every tracked path, not as a directory name:

- The changeset engine's `ownerOf` treats `.` as owning every path, still preferring the longest member directory.
- `memberChangelogPathOf` writes `CHANGELOG.md`, not `./CHANGELOG.md`, so the path the bump reports is the path git stages and replays.
- The turbo evidence's `inputPathOf` already maps both `.` and `''` to the file's repository-relative path, so build-input comparisons see the root member's files.
- A `set` of member paths is replaced by a predicate: membership is `dir === '.' || path.startsWith(dir + '/')`.

The publish side has the same reader: the flake function `mkPnpmWorkspacePackages` consumes `workspace-projects.nix`, which now returns `[ "." ]` for a single-package root and keeps the workspace glob path unchanged. The tarball name, the `pnpm pack` working directory and the `--filter <name>...` build all accept `.`, so the root tarball lands in `workspace-tarballs`.

## Why This Works

**Invariant — topology is declared, not inferred.** Membership is a function of the repository's own declaration plus the root manifest, never of how many rows survive a filter.

$$\text{members} = \begin{cases}
\{\, r \in \text{rows} : \operatorname{relative}(\text{root}, r) \neq \epsilon \,\} & \text{if } \texttt{pnpm-workspace.yaml} \text{ declares } \texttt{packages} \\
\{\, \text{root} \,\} \text{ when named and not private} & \text{otherwise}
\end{cases}$$

**Invariant — a root member's directory is `.`, the identity of `path.join`.** It satisfies `RelativePath` and composes with every join, so no stage needs a second "is this the root" branch beyond the string comparison that the composition needs anyway.

**Invariant — the enumeration supplies the member; no later stage re-derives membership.** Tag names and GitHub releases are keyed by package name, so they follow the member unchanged. Ownership, changelog paths and packing are the only directory consumers, and each was checked.

## Prevention

- **Fixture the three topologies.** The workspace adapter's listing suite holds a settings-only workspace file, a missing workspace file, a private root, and a workspace whose globs match nothing; the last two must stay empty.
- **Fixture the downstream paths.** A gate case places a member at `.` and a change under `src/`, proving the root owns tracked files; a bump case proves the root manifest and `CHANGELOG.md` move under `repository` storage.
- **Prove the pipeline.** The e2e suite runs the same gate, plan, bump, tag and release phases against both a workspace fixture and a single-package root fixture, including the gate replay of the root release commit, and evaluates the tarball builder on the root fixture. The flake's `workspace-single-package` check asserts the tarball set names the root package and a private root packs nothing.
- **Anti-pattern to audit for:** any consumer that computes a member path as `${member.dir}/${file}` instead of joining, and any logic that chooses a topology from an empty member list.

## Related Issues

- `docs/solutions/runtime-errors/pnpm-root-importer-row-fails-member-enumeration.md` — the original filter, and why the brand must not be relaxed. The single-package root is the case it did not cover; the filter remains for workspaces.
