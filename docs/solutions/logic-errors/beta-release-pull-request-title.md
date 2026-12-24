---
title: A beta release pull request carried the stable title
date: 2026-12-23
category: logic-errors
module: release-title
problem_type: logic_error
component: release
severity: medium
symptoms:
  - A beta release pull request and its release commit carried the configured stable title unchanged
  - Both channels could have open release pull requests whose titles looked identical
tags:
  - beta
  - release-pr
  - title
---

# A beta release pull request carried the stable title

## What was wrong

The wrong assumption was that the configured pull request title applies to
both channels unchanged. A base branch and `beta` each keep their own release
pull request open at once, so sharing a configured title leaves no way to tell
which release a pull request belongs to.

The channel already selects a different base and branch for `beta`. The title,
by contrast, was taken from the configured value with no channel distinction.
A title passed explicitly is a deliberate override and must stay exactly as
given; the suffix belongs only to the configured title on `beta`.

How to spot it: the release pull requests for the two channels have the same
title, or the release commit on `beta`'s release branch carries the base
branch's configured subject.

## What would have caught it

A release run on both branches from one workspace, asserting that the beta
pull request and its release commit end with a space and `(beta)` while the
base branch keeps the configured title. A case passing an explicit title
checks that an explicit override is not suffixed.

## Invariants

1. **The channel decides the configured title's suffix.** `beta` appends a
   space and `(beta)` to the configured title; every other channel keeps it
   unchanged.
2. **An explicit title wins.** A title provided on the command line is used as
   given on every channel.
3. **One title flows to both writes.** The release commit message and the pull
   request title, created or updated, are the same computed title.
4. **Beta maintenance titles are separate.** Beta sync and beta land set their
   own titles and do not take the release pull request's suffix.
