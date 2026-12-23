---
"@systemfsoftware/version-management": minor
"@systemfsoftware/changeset-management": minor
"@systemfsoftware/github-release-management": minor
"@systemfsoftware/release-language": minor
"@systemfsoftware/changeset-engine": minor
"@systemfsoftware/github-release-engine": minor
"@systemfsoftware/version-engine": none
"@systemfsoftware/changesets-adapter": none
"@systemfsoftware/cli-adapter": none
"@systemfsoftware/git-adapter": none
"@systemfsoftware/git-hooks-engine": none
"@systemfsoftware/github-adapter": none
"@systemfsoftware/pnpm-adapter": none
"@systemfsoftware/process-adapter": none
"@systemfsoftware/workspace-adapter": none
---

List private packages in `privatePackages` in `release.jsonc` to tag them, create their GitHub Releases and require intents for their changes. A Nix build packs a private package when `members` names it, and the `npm-publish` job never uploads it.
