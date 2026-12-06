---
"@systemfsoftware/github-release-engine": none
---

`release.yml` takes a `publish-command` that runs between capturing the cycle and tagging, and tags only the members it reports as published; `environment` and `release-runs-on` set the release job's deployment environment and runner. It exposes `this_cycle`, and no longer requires `ci-workflow`: without it the release pull request gets no dispatched CI run.
