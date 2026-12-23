---
"@systemfsoftware/release-language": minor
"@systemfsoftware/process-adapter": patch
"@systemfsoftware/changeset-engine": patch
"@systemfsoftware/changeset-management": patch
"@systemfsoftware/github-release-engine": patch
---

The changeset check recognises a `beta sync` pull request by its sync commit instead of its branch name, so a merge
queue draft of it passes too.
