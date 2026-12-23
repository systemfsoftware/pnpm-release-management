# CI

The two reusable workflows, their inputs, the permissions a caller grants, and how each job builds the tools it runs.

| Workflow              | Inputs                                                                                                        | Outputs               | Caller must grant                                           |
| --------------------- | ------------------------------------------------------------------------------------------------------------- | --------------------- | ----------------------------------------------------------- |
| `release.yml`         | `ci-workflow`, `artifacts-dir`, `runs-on`, `release-runs-on`, `environment`, `publish-command`, `npm-publish` | `phase`, `this_cycle` | `contents: write`, `pull-requests: write`, `actions: write` |
| `changeset-check.yml` | `base-sha`, `node-version`; `devshell`, `tools-ref` (ignored)                                                 |                       | `contents: read`, `pull-requests: read`                     |

`phase` is `release` when the `plan` job found a version that is not yet tagged,
`version` when there is a release PR to merge, and `none` when there is nothing
to do. Under the `surfaces` and `changesets` strategies `plan` answers `version`
whenever intents are pending. When pnpm versions, only its version step knows
what is pending, so `version` comes from `reconcile` opening or updating the
release PR. It is empty when `plan` failed. A caller gates its own jobs on it through `needs.<caller-job>.outputs.phase`, for
example a job that should run only on a push that releases. `this_cycle` is the
number of members whose version has no tag yet.

`publish-command` runs the caller's own publish work inside the `release` job,
between capturing the cycle and tagging, and only the members it reports as
published are tagged; the README's "Publishing before tagging" shows the inputs.

The jobs run in this order, so that a version is released before the next one is
planned:

1. `plan` derives the phase from the commit that started the run.
2. `publish` (with `npm-publish: true`) uploads every version npm lacks, on every
   run. It skips `0.0.0`. One `publish` job runs at a time per repository.
3. `release` tags the cycle and creates its GitHub Releases. It does not run when
   `publish` failed, so nothing npm rejected is tagged and the next run retries.
4. `reconcile` updates the release PR, when neither job before it failed. It
   fetches and resets onto the current head of the branch that triggered the run, and derives the
   phase again. A head that still owes a release is left to its own run;
   otherwise `bump` and `pr` run there. When `bump` changed the tree, `pr` opens
   or updates the release PR; when it changed nothing, `pr` closes a release PR
   still open, or stays vacant. The job's concurrency group
   (`release-pr-<repository>-<branch>`) keeps
   two runs on one branch from reconciling at once.

A push to the configured base releases stable versions and a push to `beta` releases prereleases ([beta.md](beta.md)).
`plan` refuses a run on any other branch.

Owed versions come first: while one member cannot be published or tagged, the
release PR is not updated, whatever changesets are pending.

`plan`, `publish` and `release` stay on the commit that started the run.
`release-pr/LAWS.bend` states what reconciliation guarantees and
`release-pr/PROOF.bend` proves it.

Every job in both workflows stops after 60 minutes, so a stuck job frees its
runner instead of holding it for GitHub's 360, and writes its wall time to the
step summary.

The `pull_request` runs of a pull request opened or updated with the workflow
token wait for a maintainer's approval, so they never run on their own.
`release pr --output <file>` appends `outcome` (`created`, `updated`, `closed`
or `vacant`), `number` and `branch` to the file. `release.yml` passes
`$GITHUB_OUTPUT`, and when the outcome is `created` or `updated` it dispatches
the caller's CI workflow (`ci-workflow`, which must accept `workflow_dispatch`)
on that branch. A failed dispatch fails the job. With `ci-workflow` unset,
nothing is dispatched. That gives the release PR the
checks the branch protection requires.

`release.yml` and `changeset-check.yml` run the apps built from their own
commit, not the caller's. Each job builds
`github:${{ job.workflow_repository }}/${{ job.workflow_sha }}#release-tools`,
the `release-tools` of the exact revision of this repository the caller's
`uses:` resolved to, and runs those binaries by path (`"$RELEASE_TOOLS/<app>"`).
`release.yml` runs them inside the caller's dev shell
(`nix develop --command "$RELEASE_TOOLS/<app>" …`). A caller on `@main`
therefore always gets the flags `@main` passes, whatever revision its
`flake.lock` pins for its `pnpm-release-management` input; that pin still
decides the `release-tools` in its dev shell for local use, and
`nix flake update pnpm-release-management` still moves it. The caller's
`devShells.<system>.default` must provide pnpm, the `sandbox` and
`SANDBOX_PNPM_STORE` (see [Distribution through Nix](distribution.md)). A
caller whose dev shell is not in its root flake names the flake that holds it
in `dev-shell` (for example `path:./nix`); the default is `.`.
The job needs the `job.workflow_*` context: github.com provides it (self-hosted
runners from actions/runner v2.334.0), GitHub Enterprise Server does not. A job
that cannot read it fails before running any tool. Both workflows need Nix:
they install it on hosted runners, and a self-hosted runner must provide it.

The changeset check installs nothing from the caller and enters no dev shell:
it takes the caller's checkout and its pinned pnpm (with `node-version`, on
hosted runners), builds `release-tools` at this workflow's own revision with
Nix, and runs `"$RELEASE_TOOLS/changeset-management" check` against that tree.
pnpm is there for member enumeration (`pnpm ls -r`), which reads the workspace
manifest and needs no install. Under `"gate": { "strategy": "turbo" }` the
Turbo that judges the pull request is the platform binary the check fetches
and verifies against the caller's lockfile (see [Configuration](configuration.md)),
so the job needs no `node_modules`.

`tools-ref` and `devshell` are accepted and ignored: `devshell` configured the
install the check no longer performs, and `tools-ref` never did anything.
Removing an input a caller passes fails that caller's workflow, so an input can
be dropped only once no caller passes it: a caller still passes
`tools-ref: main`, so drop it from the callers first. This repository's own CI
calls the check with no inputs.
