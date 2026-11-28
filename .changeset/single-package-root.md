---
"@systemfsoftware/workspace-adapter": minor
"@systemfsoftware/release-language": patch
"@systemfsoftware/changeset-engine": patch
---

A repository whose only package is its root now releases. Topology is read from `pnpm-workspace.yaml`'s `packages` key: without it the named, non-private root manifest is the one member, at the root directory. The root then owns every tracked file, the bump writes its `package.json` and `CHANGELOG.md`, and its tag, GitHub Release and packed tarball carry its own name and version. Repositories with a `packages` list behave exactly as before.
