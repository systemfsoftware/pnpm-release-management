---
title: Let pnpm decide versions and release betas from a beta branch - Plan
type: feat
date: 2026-12-22
artifact_contract: ce-unified-plan/v1
product_contract_source: ce-plan-bootstrap
execution: code
---

# Let pnpm decide versions and release betas from a beta branch - Plan

## Goal Capsule

- **Objective:** A maintainer can publish a beta of unfinished work without a stable user ever receiving it, and every merged change reaches a release.
- **Means:** pnpm's native `pnpm version -r` plans and writes versions; this toolchain keeps release pull requests, tags, GitHub Releases, the changeset gate and Nix packages (KTD1). Betas come from a `beta` branch (R8).
- **Authority:** Requirements here, then `AGENTS.md` and `CODING_STANDARDS.md`, then the technical decisions.
- **Stop conditions:** Stop after the trial (U11) if any of its exit checks fails. Stop and ask if a change to `release-pr/LAWS.bend` or `release-pr/SPEC.bend` turns out to be necessary.
- **Execution profile:** Several pull requests, grouped under Implementation Units. The executor opens, reviews and lands each one in order.

---

## Product Contract

### Summary

pnpm replaces the bundled changesets engine for version planning, changelogs and the record of consumed changesets.
Stable versions are released from the base branch and betas only from `beta`.
Publishing happens before tagging, and both happen before the next version is planned.
Compiled binaries and other packages that do not ship through npm keep releasing through tags, GitHub Releases and Nix.
The rollout starts with one repository and ends when the changesets engine is deleted.

### Problem Frame

This repository maintains about 2,000 lines that do what pnpm 12 does natively, and it has no way to release a beta.

It also has a live defect.
The plan phase is `version` whenever a changeset is pending, even when a merged release is still untagged.
A changeset that lands right after a release pull request merges therefore stops that release from being published or tagged.
Under pnpm the same order would lose the change: pnpm consumes a changeset against a version npm does not hold yet, without raising the version.

The npm publish job also downloads and runs pnpm through `npx` while it holds a publishing token.

### Key Decisions

- **pnpm owns version planning.** It reads the same `.changeset` files and planned identical versions for a real 14-package release. Governs R1, R2, R3.
- **Betas come only from a `beta` branch.** (session-settled: user-directed — chosen over beta packages on the base branch: the base branch only ever releases stable versions.) Governs R8, R9, R10, R11.
- **Binaries are never published to npm.** (session-settled: user-directed — chosen over restarting npm publishing for them: they ship through Nix and GitHub Releases.) Governs R12, R13.
- **A dependent is released only when it has to be.** An npm user already receives an in-range update, so re-releasing the dependent adds a version with no change in it. Governs R4.

### Requirements

**Versioning**

- R1. A release pull request contains the versions, changelogs and changeset ledger that `pnpm version -r` writes.
- R2. Each released package has a `CHANGELOG.md` in its own directory, and its GitHub Release body is that version's section.
- R3. Cargo, TOML, JSON and Nix version surfaces follow the package they name.
- R4. A package whose workspace dependency is released is itself released only when the new version leaves its declared range.

**Release order**

- R5. A version that is not tagged yet is published and tagged before any new version is planned, whatever changesets are pending.
- R6. A version is tagged only after npm accepts it, when the repository publishes to npm.
- R7. The publish job runs only tools pinned by this repository.

**Beta channel**

- R8. A push to `beta` maintains a release pull request into `beta`, and merging it publishes `-beta.N` versions.
- R9. The base branch refuses a pull request that would put a prerelease version on it.
- R10. Beta packages get the npm tag `beta`, and their GitHub Releases are marked as prereleases. Neither changes what `latest` points at.
- R11. Landing beta work on the base branch leads to one ordinary stable release that covers every change made during the beta.

**Packages outside npm**

- R12. A repository can release named packages that are never published to npm, with tags, GitHub Releases and Nix tarballs.
- R13. The npm publish job never uploads such a package.

**Rollout**

- R14. A repository moves to pnpm versioning by its own pull request, and repositories that have not moved keep releasing as before.
- R15. When every repository has moved, one versioning path remains.

### Key Flows

- F1. Stable release
  - **Trigger:** A push to the base branch.
  - **Steps:** Publish and tag anything untagged; then plan versions from the branch head and open, update or close the release pull request.
  - **Covered by:** R1, R5, R6
- F2. Beta release
  - **Trigger:** A push to `beta`.
  - **Steps:** The same as F1, with every released package in pnpm's `beta` lane and prerelease publishing.
  - **Covered by:** R8, R10
- F3. Keep a beta up to date
  - **Trigger:** A maintainer runs the sync command on `beta`.
  - **Steps:** Merge the base branch; keep the higher version of each package; keep both branches' ledger entries; propose the result as a pull request into `beta`.
  - **Covered by:** R8
- F4. Land a beta
  - **Trigger:** A maintainer runs the land command.
  - **Steps:** Open a pull request into the base branch that holds the beta's source changes and changesets without its version output. After it merges, F1 releases the stable versions. Delete `beta`; the next beta starts from the base branch.
  - **Covered by:** R9, R11

### Acceptance Examples

- AE1. Late changeset. **Covers R5.** Given `a@1.1.0` is merged but untagged, when a changeset for `a` lands, then `a@1.1.0` is published and tagged first, and the new changeset produces `a@1.2.0`.
- AE2. Independent channels. **Covers R8.** Given a breaking change to `a` on `beta`, when a fix to `a` lands on the base branch, then `beta` offers `a@2.0.0-beta.0` and the base branch offers `a@1.0.1`.
- AE3. Landing. **Covers R11.** Given AE2 and a second beta change, when the beta lands, then the base branch plans `a@2.0.0` from `1.0.1`, its changelog lists both beta changes, and no version on the base branch ever contained `-beta`.
- AE4. Overtaken beta. **Covers R8.** Given `a@2.0.0-beta.0` on `beta`, when the base branch releases `a@2.0.0` and the beta syncs, then the next breaking beta change is `a@3.0.0-beta.0`.
- AE5. Restarted beta. **Covers R8.** Given `a@2.0.0-beta.0` was published and its branch was deleted unlanded, when a new beta plans the same version, then the version step fails and names the tag that already exists.
- AE6. In-range dependent. **Covers R4.** Given `b` depends on `a` through `workspace:^`, when `a` goes from `1.0.0` to `1.0.1`, then `b` is not released.
- AE7. Failed publish. **Covers R6.** Given npm rejects one package, when the run ends, then that package has no tag, the run is red, and the next run retries it.

### Success Criteria

- The trial repository completes one stable release and one beta-to-stable cycle without a manual repair commit.
- No consumer workflow contains its own version-planning or beta logic.

### Scope Boundaries

Outside this work:

- npm staged publishing, where a person approves each upload. A repository can add it later without changing versioning.
- More than one prerelease channel. `beta` is the only one until a second is needed.
- pnpm's registry changelog mode. It keeps consumed changesets until npm confirms a release and composes the changelog inside `pnpm publish`, which this pipeline bypasses by publishing prebuilt tarballs.

---

## Planning Contract

### Key Technical Decisions

- KTD1. **A new `pnpm` engine sits behind the existing versioning seam until rollout ends.** A `versioning` block without a `strategy` selects pnpm; `changesets` and `surfaces` keep working until U13 deletes them. The final config shape therefore needs no second migration. Consumers pin this repository by commit, so nothing changes for one until it moves its pin.
- KTD2. **The tool runs the consumer's own pnpm and requires 12.9.0 or newer.** An older version is refused with the version found and the version needed. 12.9.0 is the version the behaviour below was measured on.
- KTD3. **The release pull request is decided by what the version step changed, not by counting changesets.** A beta keeps its changesets until it goes stable, so a repository that counted files would ask for a version step forever. pnpm's plan is not parsed either: 12.9.0 accepts `--json` on a dry run but prints text.
- KTD4. **An untagged version is owed, and owed versions come first.** This keeps the plan readable from repository state alone. Publishing before tagging makes the tag mean "shipped".
- KTD5. **The branch name selects the channel, and the lane is never committed.** On `beta` the version step sets the lane, runs `pnpm version -r --no-git-checks`, then restores `pnpm-workspace.yaml`. A committed lane would drop that file's comments, and landing would have to remove it again.
- KTD6. **Landing removes the beta's version output and lets the base branch release normally.** Version output is each member's `version`, `CHANGELOG.md`, the ledger and the configured surfaces. The alternative, graduating the lane on `beta` and merging the result, was tested and rejected: a package bumped only because its dependency changed stayed at `1.0.1-beta.0`.
- KTD7. **The gate checks a release commit by its contents, not by replaying the version step.** Replay would need npm and would depend on what npm held that day. The commit counts as a release only if it touches nothing but version output and every changed version is explained. A version is explained by its own ledger entry, or by a workspace dependency whose version also changed in that commit. pnpm writes no ledger entry for a package bumped only through a dependency.
- KTD8. **A package outside npm is `private: true` and listed in `release.jsonc`.** pnpm versions private packages without asking npm, and marking them private makes an accidental upload impossible. The field is `privatePackages`.
- KTD9. **The root package can be versioned like any member.** pnpm bumped a private root from a changeset that names it, so repositories on the `surfaces` strategy need no separate engine.

### High-Level Technical Design

These diagrams show direction, not exact names.

Order of jobs in one run, the same on both branches:

```mermaid
flowchart TB
  P[Push to base or beta] --> D{Any untagged version at this commit?}
  D -->|yes| N[Publish to npm if enabled]
  N -->|accepted| T[Tag and create GitHub Releases]
  N -->|rejected| F[Fail; stays untagged for the next run]
  D -->|no| H[Move to the branch head]
  T --> H
  H --> O{Untagged version at the head?}
  O -->|yes| E[Stop; the newer push has its own run]
  O -->|no| V[Version step, then release pull request]
```

How versions move between the branches:

```mermaid
sequenceDiagram
  participant M as base branch
  participant B as beta
  M->>B: create branch at a 1.0.0
  B->>B: release a 2.0.0-beta.0
  M->>M: release a 1.0.1
  M->>B: sync, higher version wins
  B->>B: release a 2.0.0-beta.1
  B->>M: land source and changesets only
  M->>M: release a 2.0.0
  Note over B: deleted; next beta starts from base
```

### Assumptions

- Dropping automatic re-releases (R4) was proposed to the maintainer with its trade-off and not objected to. The trade-off is that a Nix package can change slightly under an unchanged version when only its dependency moved.
- The rollout covers every consumer (R14, R15), on the same basis.
- Command-line tools written in JavaScript that do not publish today stay off npm, like the compiled binaries.
- npm trusted publishing accepts uploads from `beta`, because a trusted publisher names a repository and workflow file rather than a branch. U11 confirms it.

### Risks & Dependencies

| Risk                                                  | Mitigation                                                                                             |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| pnpm changes its release behaviour in a later version | The container test pins a pnpm version and covers AE1 to AE6; raising the pin reruns them              |
| The version step now needs npm to answer              | A failed lookup fails the job before anything is written, and the next run starts clean                |
| pnpm's changelog format fails a consumer's formatter  | U11 runs the consumer's own format check on the release pull request before any other repository moves |
| A beta reuses a version that is already published     | The version step refuses a planned version whose tag exists (AE5)                                      |
| Several consumers are on pnpm 11                      | Each upgrades to pnpm 12 in its own pull request before U12 moves it                                   |

---

## Implementation Units

| Unit | Title                                                 | Main files                                                                           | Depends on |
| ---- | ----------------------------------------------------- | ------------------------------------------------------------------------------------ | ---------- |
| U1   | Publish with pinned tools                             | `.github/workflows/release.yml`, `flake.nix`                                         | none       |
| U2   | Owed versions come first in the plan                  | `packages/github-release-engine/src/plan-release.workflow.ts`                        | none       |
| U3   | Publish, tag, then version                            | `.github/workflows/release.yml`                                                      | U1, U2     |
| U4   | pnpm version engine                                   | `packages/pnpm-adapter/`, `packages/version-engine/`                                 | U3         |
| U5   | Decide the release pull request from the version step | `packages/github-release-engine/src/plan.ts`, `pull-request.ts`                      | U4         |
| U6   | Gate checks release commits by contents               | `packages/changeset-engine/src/release-commits.ts`                                   | U4         |
| U7   | Release packages outside npm                          | `packages/github-release-engine/src/cycle.ts`, `nix/lib/pnpm-workspace-packages.nix` | U4         |
| U8   | Beta channel                                          | `apps/version-management/`, `.github/workflows/release.yml`                          | U5         |
| U9   | Sync and land commands                                | `apps/github-release-management/`                                                    | U8         |
| U10  | Refuse prerelease versions on the base branch         | `packages/changeset-engine/src/gate-changes.workflow.ts`                             | U6         |
| U11  | Trial in one repository                               | consumer repository                                                                  | U5 to U10  |
| U12  | Move the remaining repositories                       | consumer repositories                                                                | U11        |
| U13  | Delete the changesets engine                          | `packages/changesets-adapter/`, `packages/version-engine/`                           | U12        |

### PR1: Pin the publish tools

**Waits on:** nothing. It is separate because it closes a live supply-chain gap.

### U1. Publish with pinned tools

- **Goal:** The npm publish job stops running code fetched at run time.
- **Requirements:** R7
- **Files:** `.github/workflows/release.yml`, `flake.nix`, `docs/ci.md`, `docs/solutions/build-errors/npm-refuses-to-run-inside-a-pnpm-root.md`
- **Approach:** Add a flake output holding Node.js and pnpm. The job builds it at the workflow's own commit, as it does for `release-tools`, and it replaces both `npx --yes pnpm@12.21.0` and the unpinned `nixpkgs#nodejs_26`. Keep pnpm at 12.21.0 or newer for this output. The locked nixpkgs has 12.9.0, and trusted publishing is only proven here on 12.21.0. Retire the npm-in-a-pnpm-root record, whose condition this meets.
- **Test scenarios:**
  - The built output reports a pnpm version of at least 12.21.0.
  - No workflow file contains `npx`, `pnpm dlx` or `nixpkgs#`.
  - The first consumer release on this commit publishes through trusted publishing.
- **Verification:** The Nix build succeeds on both supported architectures and one consumer publish run is green.

### PR2: Publish before tagging, and both before versioning

**Waits on:** PR1 to merge first; both edit the publish job.

### U2. Owed versions come first in the plan

- **Goal:** An untagged version always yields the `release` phase.
- **Requirements:** R5
- **Files:** `packages/github-release-engine/src/plan-release.workflow.ts`, its tests, `docs/ci.md`
- **Approach:** `planCaseOf` returns the owed case only when nothing is pending; drop that condition. `docs/ci.md` already describes the corrected behaviour.
- **Execution note:** Start with a failing test for AE1.
- **Test scenarios:**
  - One untagged version and one pending changeset gives `release` with that version in the cycle.
  - No untagged version and one pending changeset gives `version`.
  - Neither gives `none`.
  - An untagged version listed as deferred, with a pending changeset, gives `version`.
- **Verification:** The package's tests pass and the container test covers AE1.

### U3. Publish, tag, then version

- **Goal:** The workflow follows the job order in the design.
- **Requirements:** R5, R6
- **Files:** `.github/workflows/release.yml`, `docs/ci.md`, `release-pr/main.bend`, `e2e/tests/pipeline.integration.test.ts`, a new record under `docs/solutions/logic-errors/`
- **Approach:** Split today's `plan` job into a job that derives the phase and a later job that reconciles the release pull request. The release job waits for npm publishing. Publishing runs on every push, so a version that was tagged earlier but never reached npm is uploaded too. It skips `0.0.0`, which the release cycle already treats as not started. The reconcile job runs when publishing and tagging succeeded or were not needed. It derives the phase again at the branch head and stops if that head owes a release. Keep the publishing token in the publish job only. Update the job names and comments in `main.bend` that describe the YAML; the laws stay as they are.
- **Test scenarios:**
  - AE1 end to end: the first version is tagged before the second is planned.
  - AE7: a rejected upload leaves no tag and fails the run, and a second run publishes and tags.
  - A tagged version that npm lacks is uploaded before the next version step.
  - A public package at `0.0.0` is not uploaded.
  - A repository that does not publish to npm tags and creates GitHub Releases as before.
  - A newer push that owes a release makes the older run leave the release pull request alone.
- **Verification:** Container test and `bend PROOF.bend --verdict` pass.

### PR3: pnpm version engine

**Waits on:** PR2 to merge first. Without it, pnpm would drop late changesets.

### U4. pnpm version engine

- **Goal:** A repository can choose pnpm to plan and write its versions.
- **Requirements:** R1, R2, R3, R4, R14
- **Files:** new `packages/pnpm-adapter/`, `packages/release-language/src/Config.schema.ts`, `packages/version-engine/src/bump.ts`, `apps/version-management/src/boundary.ts`, `e2e/tests/pipeline.integration.test.ts`
- **Approach:** Per KTD1 and KTD2. Require `versioning.changelog.storage: repository` in `pnpm-workspace.yaml` and refuse with the line to add when it is missing. Refuse a changeset for a public package still at `0.0.0`, and say to set its first version, because pnpm would consume the changeset and leave the version at `0.0.0`. After pnpm writes, apply the existing surface writers using the version of the package each surface names. This path writes no changelog and deletes no changeset itself.
- **Patterns to follow:** `packages/changesets-adapter/src/ChangesetsPortLive.ts` for the port, `packages/process-adapter` for running a command.
- **Test scenarios:**
  - Two changesets for one package give one version and one changelog section listing both.
  - AE6, and the same case with a breaking change, where the dependent is released.
  - A Cargo surface naming a released package gets its version in `Cargo.toml` and `Cargo.lock`.
  - A changeset naming a private root package bumps the root.
  - pnpm 11 is refused with the found and required versions.
  - Missing changelog storage is refused with the setting to add.
  - A changeset for a public package at `0.0.0` is refused by name.
  - A failing npm lookup leaves the working tree unchanged.
- **Verification:** Package tests, container test, and a dry comparison against the changesets engine on a real consumer checkout that differs only by R4.

### U5. Decide the release pull request from the version step

- **Goal:** The release pull request exists exactly when the version step changes something.
- **Requirements:** R1, R5
- **Files:** `packages/github-release-engine/src/plan.ts`, `packages/github-release-engine/src/pull-request.ts`, `packages/github-release-engine/src/pull-request.workflow.ts`, `packages/release-language/src/MemberChangelog.ts`
- **Approach:** Per KTD3, for the pnpm engine only. `plan` answers whether a release is owed. The workflow's `phase` output stays `release`, `version` or `none`: without an owed release it is `version` when the reconcile job created or updated a pull request, else `none`. The release commit includes the ledger and per-package changelogs.
- **Test scenarios:**
  - After a version step that keeps its changesets, `pr` opens the release pull request instead of refusing it as unversioned.
  - After that pull request merges and is tagged, the phase is `none` while the changesets still exist.
  - A changeset with only `none` bumps is consumed without releasing anything.
- **Verification:** Package tests and container test pass.

### U6. Gate checks release commits by contents

- **Goal:** The changeset gate accepts a genuine release commit and rejects one with other changes in it.
- **Requirements:** R1
- **Files:** `packages/changeset-engine/src/release-commits.ts`, `packages/changeset-engine/src/gate-changes.ts`, their tests
- **Approach:** Per KTD7, for the pnpm engine only. In a `package.json`, only the `version` field may differ. Replay stays for the old engines until U13.
- **Test scenarios:**
  - A commit written by U4 passes without a new changeset.
  - The same commit with one source line added is refused.
  - A package bumped only because its dependency was released passes without a ledger entry.
  - A version changed by hand, with no ledger entry and no released dependency, is refused.
  - A `package.json` with a version and a dependency change is refused.
  - A beta release commit that deletes no changeset passes.
- **Verification:** Package tests pass with the network disabled.

### PR4: Packages outside npm

**Waits on:** PR3 to merge first.

### U7. Release packages outside npm

- **Goal:** Binaries and Nix-only packages keep releasing under pnpm versioning.
- **Requirements:** R12, R13
- **Files:** `packages/release-language/src/Config.schema.ts`, `packages/github-release-engine/src/cycle.ts`, `nix/lib/pnpm-workspace-packages.nix`, `nix/lib/workspace-projects.nix`, `nix/sandbox/proofs.nix`, `docs/distribution.md`
- **Approach:** Per KTD8. Listed private packages enter the release cycle and the changeset gate. In Nix, a private package is packed only when the caller names it in `members`; the default still packs public packages only. The tarball index marks private packages and the publish job skips them. Also correct `docs/distribution.md`, which says a packed `workspace:` range is always an exact version; that holds only for `workspace:*`.
- **Test scenarios:**
  - A listed private package is versioned, tagged and gets a GitHub Release.
  - An unlisted private package is versioned by pnpm but gets no tag.
  - A listed name that is not a private workspace package is refused by name.
  - A Nix build naming a private member packs it, and one without `members` does not.
  - The publish job uploads nothing for a private package even with npm publishing on.
- **Verification:** Package tests, container test and the Nix proofs pass.

### PR5: Beta branch

**Waits on:** PR3 to merge first. It can proceed beside PR4.

### U8. Beta channel

- **Goal:** `beta` releases prereleases through the same pipeline.
- **Requirements:** R8, R10
- **Files:** `apps/version-management/src/boundary.ts`, `apps/github-release-management/src/boundary.ts`, `packages/pnpm-adapter/`, `packages/github-release-engine/src/github-release.ts`, `packages/github-adapter/src/ForgeLive.ts`, `.github/workflows/release.yml`, `release-pr/main.bend`
- **Approach:** Per KTD5. Take the running branch from the workflow: the configured base is stable, `beta` is the beta channel, and any other branch is refused. The beta release branch is `changeset-release/beta`. Fetch, reset and concurrency follow the running branch instead of the default branch. Publishing chooses the npm tag from the version itself, so a prerelease can never go out as `latest`.
- **Test scenarios:**
  - AE2: both branches keep their own open release pull request.
  - A second beta change gives `-beta.1`; a package with no new change keeps its version.
  - After the version step, `pnpm-workspace.yaml` is unchanged on success and on failure.
  - AE5 fails and names the existing tag.
  - A prerelease GitHub Release is marked as one and does not become the latest release.
  - Publishing `2.0.0-beta.0` passes the `beta` tag, and publishing `2.0.0` passes `latest`.
- **Verification:** Container test runs both branches; `bend PROOF.bend --verdict` passes with the laws unchanged.

### U9. Sync and land commands

- **Goal:** Moving work between the branches never needs a hand-resolved version conflict.
- **Requirements:** R8, R9, R11
- **Files:** `apps/github-release-management/src/main.ts`, new workflow modules in `packages/github-release-engine/src/`, `packages/git-adapter/src/GitLive.ts`, `docs/beta.md`, and for the sync pull request's check `packages/changeset-engine/src/gate-sync.ts`, `apps/changeset-management/src/main.ts` and `.github/workflows/changeset-check.yml`
- **Approach:** Add `beta sync` and `beta land`. Both first restore version output to the merge base, so the merge meets only real source conflicts. `sync` then sets each package to the higher of the two versions, combines the ledgers and keeps the beta changelogs. `land` commits the restored state to its own branch and opens the pull request into the base branch (KTD6). A source conflict stops the command and leaves the merge for the maintainer to finish.
- **Amended during the U11 trial:** a ruleset on `beta` refused the push that `sync` left to the maintainer, so `sync` commits to `changeset-release/sync-beta` and opens the pull request into `beta`. The changeset check recognises that pull request by the trailer the sync commit carries, so a merge queue draft of it is recognised too, and gives it its own verdict, with no change intent owed: each path holds the git merge of the two branches, each version the higher side and the ledger the union. A path git cannot merge is left to review. The pull request merges with a merge commit.
- **Test scenarios:**
  - AE3, including a package that was in the beta only because its dependency changed.
  - AE4.
  - A dependency added to a `package.json` during the beta survives landing while its version does not.
  - A real source conflict stops with the conflicting paths named, and the rerun continues.
  - Running `land` twice updates one pull request.
  - A sync pull request passes the changeset check; one carrying an edit neither side made is refused.
- **Verification:** Container test drives a full create, release, sync, release, land and stable release cycle.

### U10. Refuse prerelease versions on the base branch

- **Goal:** A beta merged by hand cannot put a prerelease version on the base branch.
- **Requirements:** R9
- **Files:** `packages/changeset-engine/src/gate-changes.workflow.ts`, its tests
- **Approach:** Add a refusal that lists each package whose version is a prerelease and names `beta land` as the fix. It applies when the pull request targets the configured base.
- **Test scenarios:**
  - `beta` merged directly into the base branch is refused with the packages listed.
  - The pull request `beta land` opens passes.
  - A release pull request into `beta` passes.
- **Verification:** Package tests pass.

### PR6: Trial

**Waits on:** PR4 and PR5 to merge. The new release tools must build from the merged commit.

### U11. Trial in one repository

- **Goal:** Prove both channels on a real npm package before any other repository moves.
- **Requirements:** R14
- **Files:** in `systemfsoftware/effect-memfs`: `release.jsonc`, `pnpm-workspace.yaml`, `.changeset/`, `.github/workflows/`
- **Approach:** It has one small published package, runs pnpm 12.9.0, and has no release pull request open. Move it while its current version is tagged and on npm. Then release one stable version and one beta, sync, and land the beta.
- **Exit checks:** All must hold, or the rollout stops:
  - The release pull request passes the repository's own checks, including formatting.
  - `latest` never points at a beta, and `beta` installs the beta.
  - The stable release after landing lists every beta change.
  - No step needed a manual repair commit or a workaround in the consumer.
- **Test expectation:** none -- the exit checks are the test.
- **Verification:** Links to the stable, beta and landed releases are in the pull request.

### PR7: Rollout

**Waits on:** the trial's exit checks to pass. One pull request per consumer repository, in any order within a wave.

### U12. Move the remaining repositories

- **Goal:** Every consumer versions with pnpm.
- **Requirements:** R12, R14
- **Files:** each consumer's `release.jsonc`, `pnpm-workspace.yaml`, `.changeset/`, `.github/workflows/` and `flake.nix`
- **Approach:** Go in waves: small npm repositories, then the large monorepo, then repositories outside npm, then this repository. Upgrade a repository on pnpm 11 first. For each one:
  - Move it only while every version is tagged and, where it uses npm, published.
  - Mark packages that do not ship through npm as `private` and list them.
  - Set changelog storage to `repository`, and delete parked changelogs.
  - Add `beta` to the release and CI workflow triggers, and confirm CI accepts `workflow_dispatch`.
- **Test expectation:** none -- each repository's own checks and first release cover it.
- **Verification:** Each repository's first release after the move is tagged, and published where it uses npm.

### PR8: Delete the old engine

**Waits on:** every PR7 pull request to merge and complete one release.

### U13. Delete the changesets engine

- **Goal:** One versioning path remains.
- **Requirements:** R15
- **Files:** `packages/changesets-adapter/`, `packages/version-engine/`, `apps/changeset-management/src/release-replay.ts`, `packages/release-language/src/Config.schema.ts`, `packages/release-language/src/MemberChangelog.ts`, `README.md`, `CONCEPTS.md`
- **Approach:** Remove both old strategies, the bundled changesets libraries, replay, and parked changelogs. A config that still names a `strategy` is refused with the field to delete. Update the Intent, Root manifest and Parked changelog entries in `CONCEPTS.md`, and add Beta channel and Version output.
- **Test scenarios:**
  - A config with `strategy` is refused and the message names the field.
  - The container test passes with only the pnpm engine present.
- **Verification:** No `@changesets/*` dependency remains in the lockfile, and all repository checks pass.

---

## Verification Contract

| Check                                                    | Applies to              | Passes when                                                         |
| -------------------------------------------------------- | ----------------------- | ------------------------------------------------------------------- |
| `pnpm check:ci`                                          | U1 to U10, U13          | Exits 0 in the dev shell                                            |
| `pnpm --filter @systemfsoftware/e2e test`                | U2 to U5, U7 to U9, U13 | Every phase passes against a registry that holds published versions |
| `cd release-pr && bend PROOF.bend --verdict`             | U3, U8                  | Every law is proved with `LAWS.bend` and `SPEC.bend` unchanged      |
| `nix build --rebuild .#workspace-tarballs` on a consumer | U7                      | Tarballs rebuild identically                                        |
| Trial exit checks                                        | U11                     | All four hold                                                       |

The container test currently asserts that nothing reaches npm. Keep that phase for repositories outside npm, and seed the local registry with released versions for the pnpm phases, because pnpm treats an unpublished version as a first release.

## Definition of Done

- Every requirement is met by a merged pull request, and each acceptance example is covered by an automated test.
- Every package or app change carries a changeset, and the late-changeset fix has a record under `docs/solutions/`.
- `docs/ci.md`, `docs/distribution.md`, `docs/beta.md` and `README.md` describe the shipped behaviour.
- Every consumer has completed a release on pnpm versioning.
- No replaced engine, unused flag or abandoned experiment remains in the tree.

---

## Appendix

### Measured pnpm 12.9.0 behaviour

Measured on a copy of a 14-package release and on a small workspace with a local registry. The small-workspace cases gave the same results on 12.30.1.

| Case                                              | Result                                                                                               |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Same changesets, both engines                     | 14 identical versions; the changesets engine added 2 packages whose dependencies were still in range |
| Repository changelog storage, no beta             | All 19 changesets deleted; 14 `CHANGELOG.md` files written                                           |
| Repository changelog storage, one package in beta | Its 2 changesets kept, the other 17 deleted; nothing left pending                                    |
| Default registry storage                          | Consumed changesets kept until npm confirms the release                                              |
| Current version not on npm, new changeset         | Changeset consumed, version unchanged                                                                |
| Private package or private root                   | Versioned without asking npm                                                                         |
| Package bumped only through a dependency          | Gets a changelog but no ledger entry                                                                 |
| Lane set without committing it                    | Works with `--no-git-checks`                                                                         |
| Beta restarted after its branch was deleted       | Plans the same `-beta.0` again                                                                       |
| Lane graduated on `beta`                          | A package bumped only through a dependency stays a prerelease                                        |
| Beta landed without its version output            | Correct stable versions and a changelog with every beta change                                       |

### Sources

- `packages/github-release-engine/src/plan-release.workflow.ts`: pending changesets hide an owed release.
- `packages/changesets-adapter/src/ChangesetsPortLive.ts`: `updateInternalDependents: 'always'`, which R4 drops.
- `docs/plans/2026-11-11-1549-feat-drop-registry-adoption-plan.md`: kept automatic re-releases while nothing was published to npm.
- [pnpm's own prerelease branch setup](https://github.com/pnpm/pnpm/pull/18662): a release branch in a lane, published under its own npm tag.
