# Beta releases

A push to `beta` releases prereleases through the same pipeline as the base branch. It needs pnpm versioning: a
`release.jsonc` whose `versioning` block names a `strategy` is refused.

## Setting up

Trigger the release workflow, and the CI workflow that guards it, on both branches:

```yaml
on:
  push:
    branches: [main, beta]
```

Then create `beta` from the base branch. A release run on any other branch is refused.

## What a beta release does

- The release pull request lives on `changeset-release/beta` and merges into `beta`. The base branch keeps its own, so
  both can be open at once.
- The release pull request and its release commit append a space and `(beta)` to the configured title, unless a `--title` is given.
- Versions are `-beta.N`. The version step puts every package on pnpm's `beta` lane while it runs and then restores
  `pnpm-workspace.yaml`, so the lane is never committed.
- Changesets stay in `.changeset/` until the beta lands. A later change raises `N`, and a package with no new change
  keeps its version.
- npm gets the dist-tag `beta`, and the GitHub Release is marked as a prerelease. `latest` does not move on either.

Do not merge `beta` into the base branch: that would put prerelease versions on it, and the changeset check refuses such
a pull request. Use `beta land`.

## Keeping beta level with the base branch

Run on a clean checkout of `beta`:

```bash
GITHUB_TOKEN=... github-release-management beta sync
```

It builds `changeset-release/sync-beta`: it takes the beta's version output back out, merges the base branch, and puts
back the beta version and changelog of each package whose beta version is higher. The ledger keeps the releases of both
branches. Then it opens a pull request into `beta`, or updates the one already open. The changeset check asks that pull
request for no changeset, and refuses it when it holds anything the merge and the higher versions do not give.

Merge it with a merge commit. A squash or rebase leaves the base branch out of `beta`'s history, and a later sync then
reports conflicts for changes `beta` already has. With Mergify, give the branch its own queue rule:

```yaml
queue_rules:
  - name: beta-sync
    merge_method: merge
    queue_conditions:
      - base = beta
      - head = changeset-release/sync-beta
```

## Landing the beta

```bash
GITHUB_TOKEN=... github-release-management beta land
```

It builds `changeset-release/land-beta`: one commit on the base branch holding the beta's source changes and
changesets, without its versions, changelogs or ledger entries. Then it opens a pull request into the base branch, or
updates the one already open. The base branch releases the changes as stable versions once that merges.

## When a merge conflicts

Both commands stop, name the conflicting paths and leave the merge in progress on their own branch. Resolve them, commit
the merge and run the same command again.

## A version that is already tagged

A beta that was deleted before it landed leaves its tags behind, and a new beta can plan the same version again. The
version step then fails with `VersionTagTaken` and names the tag. Delete the tag only when nothing was published under
it.
