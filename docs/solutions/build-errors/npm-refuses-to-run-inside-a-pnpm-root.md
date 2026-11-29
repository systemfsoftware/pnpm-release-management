---
title: npm refuses to run inside a single-package root that declares pnpm in devEngines
problem_type: build_error
component: release workflow publish step
retire_when: the publish step no longer runs npm or npx
---

## Symptom

The publish job fails with `npm error EBADDEVENGINES Invalid name "pnpm" does not match "npm" for "packageManager"` for a repository whose only package is its root.

## Cause

The step calls `npx --yes pnpm@… publish <tarball>` from the checkout. `npx` is npm, and npm checks the `devEngines` of the package in its working directory before it runs anything. In a workspace that directory is the root manifest, which usually has no `devEngines`; in a single-package repository it is the published package, whose `devEngines.packageManager` names pnpm.

## Rule

Run the publish from `$RUNNER_TEMP`: the tarball path is absolute, so nothing needs the checkout as the working directory.
