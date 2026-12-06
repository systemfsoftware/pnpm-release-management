---
"@systemfsoftware/github-release-engine": none
---

`release.yml` takes `release: false` to leave tagging to the caller, exposes `this_cycle`, and no longer requires `ci-workflow`: without it the release pull request gets no dispatched CI run. A caller that tags from its own job passes `tag --captured` a file narrowed to the members it finished, and the rest stay pending.
