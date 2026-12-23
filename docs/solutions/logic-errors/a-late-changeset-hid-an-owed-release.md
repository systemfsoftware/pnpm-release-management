---
title: A late changeset hid an owed release
date: 2026-12-22
category: logic-errors
module: packages/github-release-engine
problem_type: logic_error
component: release
severity: high
symptoms:
  - A merged release PR's versions are never tagged or published
  - A changeset merged right after a release PR turns the next run into a version phase
tags:
  - release-order
  - phase-derivation
  - publish-before-tag
---

# A late changeset hid an owed release

## Problem

A release has two halves on two events: the version step writes versions to the branch, and a later run releases them.
The phase derivation yielded `release` only when an untagged version existed and no changeset was pending. A changeset
that landed between the two halves turned the next run into `version`, so the merged versions were planned over before
anyone had published or tagged them.

A second ordering hole sat beside it: tagging and npm publishing ran in parallel, so a rejected upload could leave a
tag on a version npm did not hold.

## What was wrong

The wrong assumption: pending changesets and an owed release are alternatives, so the newer input may win. They are
ordered. Pending work is a request for the next version; an owed release is an unfinished current one.

How to spot it: a phase or state decision whose "finish what is in flight" branch is guarded by "and no new input
arrived". New input can always arrive, so the guard starves the unfinished work.

What would have caught it: a test with both inputs present at once. The existing scenario had both and asserted the
wrong winner, so it certified the defect as intended behaviour.

## Invariants

- An untagged version yields `release` whatever is pending. Versioning starts only from a state that owes nothing.
- A tag means the registry holds the version. Uploading comes first, and a failed upload stops tagging.
- A job that acts on a newer head than the one its run was planned from derives the phase again at that head. A head
  that owes a release belongs to its own run.
