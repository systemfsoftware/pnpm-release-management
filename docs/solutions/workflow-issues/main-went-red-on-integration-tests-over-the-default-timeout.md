---
title: A 5 s timeout seen under load is a defect, not host noise
date: 2026-12-23
category: workflow-issues
module: integration tests
problem_type: workflow_issue
component: testing_framework
severity: high
applies_when:
  - "A test outside the change times out at just over 5000ms"
  - "A pull request and its merge queue run passed and the change has merged"
symptoms:
  - "`Test timed out in 5000ms` naming a different test on each run"
tags: [vitest, timeout, flaky, main]
---

# A 5 s Timeout Seen Under Load Is a Defect, Not Host Noise

## Context

`main` stayed red for three merges in a row. The same timeouts had already appeared on a busy development machine,
where they were taken for host load and rerun with a longer limit. Nobody read the run on `main` after merging.

## Guidance

The wrong assumption was that a timeout which goes away with a longer limit belongs to the machine. A test that needs a
quiet machine to finish inside its limit fails the full run sooner or later.

- Spot it by the duration: failures a few milliseconds over 5000, moving between tests and packages from run to run.
- A green pull request does not run the tests at all. A green merge queue run uses the same command as `main`, so for
  a test this close to its limit it is one more draw, not proof.
- What would have caught it: reading the `main` run after each merge, and treating the first local 5 s timeout as a
  finding to fix.

The rule for new packages is in `CODING_STANDARDS.md`, under "A test that starts a process sets its own time limit".

## Why This Matters

While `main` is red, a real regression looks like the failure already there.

## When to Apply

- After merging anything, before reporting it as landed.
- When a rerun with a longer timeout turns a failure green.
