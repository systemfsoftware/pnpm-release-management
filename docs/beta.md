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
- Versions are `-beta.N`. The version step puts every package on pnpm's `beta` lane while it runs and then restores
  `pnpm-workspace.yaml`, so the lane is never committed.
- Changesets stay in `.changeset/` until the beta lands. A later change raises `N`, and a package with no new change
  keeps its version.
- npm gets the dist-tag `beta`, and the GitHub Release is marked as a prerelease. `latest` does not move on either.

Do not merge `beta` into the base branch: that would put prerelease versions on it.

## A version that is already tagged

A beta that was deleted before it landed leaves its tags behind, and a new beta can plan the same version again. The
version step then fails with `VersionTagTaken` and names the tag. Delete the tag only when nothing was published under
it.
