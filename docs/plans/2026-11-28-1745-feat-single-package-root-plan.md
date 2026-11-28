---
title: Release a repository whose only package is its root - Plan
type: feat
date: 2026-11-28
artifact_contract: ce-unified-plan/v1
product_contract_source: ce-plan-bootstrap
execution: code
---

# Release a repository whose only package is its root - Plan

## Goal Capsule

- **Objective:** a single-package repository (its one publishable `package.json` at the root, no workspace package list) releases through this tooling end to end: change intents, the gate, the release PR, tags, GitHub Releases and the npm publish. Workspace repositories behave exactly as before.
- **Execution profile:** one PR to `main`.
- **Stop conditions:** stop and report if a stage cannot represent the root package without widening `RelativePath` to admit the empty string.

## Product Contract

### Problem Frame

`WorkspaceStoreLive.listMembers` drops the root importer row by design (`docs/solutions/runtime-errors/pnpm-root-importer-row-fails-member-enumeration.md`): in a workspace the root manifest is private tooling. A single-package repository, such as an org fork of an upstream single-package project, therefore enumerates zero members, and the changeset check rejects its intent as naming a non-member package. Moving the package into a subdirectory would break the fork's upstream syncs.

### Requirements

- R0. If this unit fixed a defect or solved a problem whose cause no file in the diff already explains, the PR adds a `docs/solutions/` file that names that cause and where it lives by package and exported symbol (not a line number or code path, which rot); a file that only restates the PR title does not meet this.
- R1. The repository's topology is explicit. **Workspace:** `pnpm-workspace.yaml` declares a `packages` list. The root row is never a member, even when that list matches nothing and the root manifest is named and not private. **Single-package root:** no `pnpm-workspace.yaml`, or one with no `packages` key (pnpm settings only). Here the root package is the one member when it has a name and is not `private: true`, and otherwise there are no members.
- R2. Every stage that reads a member's directory handles the root member: changed-file ownership in the gate (every tracked file belongs to the root member), the turbo `build` hash input, changelog paths, version bumps, release tags and GitHub Releases, and the publish job.
- R3. `RelativePath` is not widened to admit `''`. The root member's directory is represented without that.
- R4. Workspace repositories' outputs are unchanged.

## Planning Contract

### Key Technical Decisions

- KTD1. Topology is read from `pnpm-workspace.yaml`'s `packages` key, not inferred from the member count, so a misconfigured workspace never promotes its root (Gemini ruling, ask 20261128T222657Z-4a0e5037).
- KTD2. The root member's directory is `.`, which satisfies `RelativePath` and joins to the root, or a discriminated root/member union where a stage needs to tell them apart.

## Implementation Units

### U1. Topology and member enumeration

- **Goal:** R1, R3.
- **Files:** `packages/workspace-adapter/src/WorkspaceStoreLive.ts` and its tests.
- **Test scenarios:** a single-package root with a publishable manifest has one member at `.`; the same with `private: true` has none; a workspace whose `packages` glob matches nothing and whose root is named and not private has none; an existing workspace fixture is unchanged.

### U2. Downstream stages accept the root member

- **Goal:** R2, R4.
- **Files:** every reader of a member directory, starting with `packages/changesets-adapter/src/ChangesetsPortLive.ts`, `packages/changeset-engine/src/release-commits.ts` and `packages/release-language/src/MemberChangelog.ts`, plus the gate's changed-file ownership and turbo hash input, tag naming, and the reusable workflows.
- **Test scenarios:** for a single-package fixture, an intent passes the changeset check; a change to `src/` moves the gate; the release PR bumps the root `package.json` and writes `./CHANGELOG.md`; the tag and release use the package's name and version; the workspace e2e fixture's outputs are byte-identical to before.

### U3. Single-package end to end

- **Goal:** R1–R4 on the real pipeline.
- **Files:** the e2e package gains a single-package fixture.
- **Verification:** the e2e release pipeline runs green in CI for both fixtures.

## Verification Contract

| Gate         | Command                                         |
| ------------ | ----------------------------------------------- |
| All CI gates | `pnpm check:ci` on CI                           |
| Pipeline     | `pnpm --filter @systemfsoftware/e2e test` on CI |

## Definition of Done

- R0–R4 hold on CI. systemfsoftware/rolldown-plugin-dts, with `packages: ['./']` removed from its `pnpm-workspace.yaml`, passes its changeset check through the merged tooling.
