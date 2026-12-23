---
"@systemfsoftware/version-management": minor
"@systemfsoftware/changeset-management": minor
"@systemfsoftware/github-release-management": minor
---

Leave `versioning.strategy` out of `release.jsonc` and pnpm 12.9.0 or newer plans the versions and writes the changelogs. The release pull request opens when that version step changes something, and the changeset check accepts the commit it wrote.
