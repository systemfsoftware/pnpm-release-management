---
title: An unchanged dev shell is still evaluated again after any edit
date: 2026-12-22
problem_type: build_error
---

# An Unchanged Dev Shell Is Still Evaluated Again After Any Edit

## Problem

Entering the shell took seconds after a one-line edit to a file the shell never reads, with every tool already in the
store.

## The wrong assumption

That a shell holding only prebuilt tools is cheap to enter because its derivation does not change.
[Removing this repository's own builds from the default shell](default-dev-shell-rebuilt-the-release-apps.md) stopped
the rebuilds, and the few seconds left were taken as the price of entry. Nix cannot know the derivation is the same
without evaluating it, and it fingerprints a flake by all of the flake's source. For a root flake that source is the
whole repository, so every edit misses the eval cache.

## How to spot it

- The first entry after an unrelated edit takes seconds and the second takes under one.
- A dry run lists only the shell derivation to build.
- A smaller checkout is faster although the shell reads none of the files left out.

## What would have caught it

Timing entry straight after an edit to a file the shell does not read. A clean tree, or a second run, hits the cache and
hides the cost.

What follows from it: a shell that people or agents enter between edits belongs to a flake whose source leaves those
edits out.
