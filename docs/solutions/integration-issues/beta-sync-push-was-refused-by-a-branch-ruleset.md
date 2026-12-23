---
title: A command that leaves a push to the maintainer fails where the branch takes only pull requests
date: 2026-12-23
category: integration-issues
module: github-release-engine
problem_type: integration_issue
component: development_workflow
symptoms:
  - "`git push origin beta` after `beta sync` fails with `GH013: Repository rule violations found` and `Changes must be made through a pull request`"
  - "The changeset check on the pushed-up commits reports a release commit that is not what the bump writes"
root_cause: missing_workflow_step
resolution_type: code_fix
severity: high
tags: [beta, sync, branch-protection, ruleset, changeset-check, container-test]
---

# A command that leaves a push to the maintainer fails where the branch takes only pull requests

## Problem

The wrong assumption: whoever runs a branch-maintenance command may push its result to the branch. `beta land` opens a
pull request, and `beta sync` did not. The first repository with a ruleset on `beta` refused the push, and opening a
pull request by hand failed the changeset check, which reads restored version output as a release commit.

## How to spot it

A command's output says to push a long-lived branch. The container fixture creates its branches with no protection, so
every push there succeeds and the test proves nothing about who may write.

## What would have caught it

A container fixture whose release branches refuse direct pushes. Until it does, run each maintenance command once
against a repository with the real ruleset before calling the flow done.

The check that accepts the resulting pull request must also pass its merge queue draft:
`docs/solutions/logic-errors/gate-read-a-branch-name-as-intent.md`.
