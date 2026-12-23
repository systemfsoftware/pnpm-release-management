---
"@systemfsoftware/release-language": minor
"@systemfsoftware/changeset-engine": minor
"@systemfsoftware/changeset-management": minor
---

The changeset check accepts a pull request that reverts an unreleased change and deletes its intent. A dropped bump is waived only when the package's non-prerelease version has a reachable git tag, its published content at the head matches that tag after resolving runtime dependency ranges and outside files that enter the tarball, no other changeset owes it more than the live intents carry, and the change that added the dropped intent is undone. Every failed condition is named in the refusal.
