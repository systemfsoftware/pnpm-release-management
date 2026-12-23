---
title: Every e2e run after a source change left the image it replaced on disk
date: 2026-12-23
category: workflow-issues
module: e2e
problem_type: workflow_issue
component: testing_framework
symptoms:
  - "`docker images -f dangling=true` lists dozens of untagged images of 4 to 5 GB each"
  - "The disk that holds Docker's data fills by tens of gigabytes on a day of e2e runs"
root_cause: missing_cleanup
resolution_type: code_fix
severity: medium
tags: [e2e, docker, testcontainers, disk]
---

# Every e2e run after a source change left the image it replaced on disk

## Problem

The e2e harness builds `pnpm-release-management-e2e:local` from the working tree. Any change under `apps/` or
`packages/` rebuilds the last layers, about 2.2 GB, and moves the tag. The image that had the tag stayed on disk with no
name, and nothing removed it. Docker's classic builder also left untagged images for its intermediate steps.

## Fix

- `setup` in `e2e/image.ts` builds the image once with buildx, before any test file starts. `startWorld` only starts a container.
- After a build that moved the tag, `setup` removes the image it replaced, unless that image has another tag.

## Checked

`beta-gate` ran after two different source changes. An old image with a second tag stayed, an old image without one was
removed, and the number of untagged images did not change.

## Prevention

- Build the image with `docker buildx build --load`, not through testcontainers. testcontainers reports a failed build only
  as `Failed to build image`: its `withBuildkit()` failed that way in the merge queue, and the cause was never found.
- Build a shared image once per run. When each test file built it in `startWorld`, one file could remove the image
  another was about to start.
- `docker rmi <id>` removes an image that has exactly one tag, even a tag someone added to keep it. Read the image's
  tags after the build, and remove it only when none are left.
