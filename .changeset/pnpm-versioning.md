---
"@systemfsoftware/version-management": minor
"@systemfsoftware/changeset-management": minor
"@systemfsoftware/github-release-management": minor
"@systemfsoftware/release-language": minor
"@systemfsoftware/version-engine": minor
"@systemfsoftware/changeset-engine": minor
"@systemfsoftware/github-release-engine": minor
"@systemfsoftware/pnpm-adapter": minor
"@systemfsoftware/process-adapter": patch
"@systemfsoftware/changesets-adapter": none
"@systemfsoftware/cli-adapter": none
"@systemfsoftware/git-adapter": none
"@systemfsoftware/git-hooks-engine": none
"@systemfsoftware/github-adapter": none
"@systemfsoftware/workspace-adapter": none
---

Leave `versioning.strategy` out of `release.jsonc` and pnpm 12.9.0 or newer plans the versions and writes the changelogs. The release pull request opens when that version step changes something, and the changeset check accepts the commit it wrote.
