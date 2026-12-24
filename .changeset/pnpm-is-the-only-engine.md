---
"@systemfsoftware/release-language": major
"@systemfsoftware/version-engine": major
"@systemfsoftware/github-release-engine": major
"@systemfsoftware/workspace-adapter": major
"@systemfsoftware/changeset-engine": patch
---

pnpm is the only versioning engine. A `release.jsonc` that names `versioning.strategy` is refused: delete the field,
give every surface the `package` whose version it follows, and set `versioning.changelog.storage: repository` in
`pnpm-workspace.yaml`. `version-management sync` takes only `check`, and release notes are read from each package's
`CHANGELOG.md`.
