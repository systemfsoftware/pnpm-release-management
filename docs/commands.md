# Commands

Every app subcommand and its flags.

| App subcommand      | What it does                                                                                                                              |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `changeset check`   | Fails when a publishable package changed without an intent naming it; replays release commits; lists deleted packages                     |
| `changeset new`     | Writes an intent file                                                                                                                     |
| `version bump`      | Consumes intents, bumps every surface, writes per-package changelogs                                                                      |
| `version sync`      | `check` or `bump <version>` across every declared surface; under pnpm versioning, `check` compares each surface with the package it names |
| `version sync-root` | Stamps the launcher manifest with the released version                                                                                    |
| `release pr`        | Commits the bumped tree to the release branch, opens, refreshes, or closes the release PR                                                 |
| `release plan`      | Derives the release phase from repository state                                                                                           |
| `release tag`       | Captures the cycle, then pushes one tag per released package                                                                              |
| `release release`   | Creates GitHub Releases from the generated changelogs                                                                                     |
| `release beta sync` | On `beta`, merges the base branch and keeps each package's higher version ([beta.md](beta.md))                                            |
| `release beta land` | Opens or updates the pull request that brings `beta`'s changes, without its version output, into the base branch                          |
| `hooks pre-commit`  | Formats and checks the staged set before a commit lands                                                                                   |
| `hooks commit-msg`  | Enforces the conventional-commit header and strips AI co-author trailers                                                                  |

Every subcommand takes `--config <path>` and otherwise loads `release.jsonc` from
the directory it is run in. The flag may name either the workspace root or a file
inside it: a directory is taken as the root, a file path means its directory is.

Flags worth knowing:

| App subcommand      | Flags                                                                                         |
| ------------------- | --------------------------------------------------------------------------------------------- |
| `changeset check`   | `<base-sha-or-ref>`, `--base`, `--skip-liveness`, `--target-branch <name>`                    |
| `release plan`      | `--output <file>`, `--deferred <file>`, `--remote <name>`, `--running-branch <name>`          |
| `release pr`        | `--base`, `--branch`, `--running-branch <name>`                                               |
| `version bump`      | `--running-branch <name>`                                                                     |
| `release tag`       | `--captured <file>`, `--output <file>`, `--exclude`, `--json`, `--dry-run`, `--remote <name>` |
| `release release`   | `--captured <file>`, `--assert`, `--dry-run`                                                  |
| `version sync`      | `check \| bump <version>`                                                                     |
| `version sync-root` | `--manifest <path>`, `--version <version>`, `--dry-run`                                       |

`--running-branch` names the branch a release run is for: the configured base releases stable versions, `beta` releases
prereleases ([beta.md](beta.md)), and any other name is refused. Without it the command acts for the base.

`--target-branch` names the branch a pull request merges into. Under pnpm versioning, `changeset check` refuses
prerelease versions when that branch is the configured base or is not given.

`--output` on `release tag` captures the cycle _and_ skips pushing: the workflow
captures once, then hands the same file to tagging and the release step so both
agree on what this cycle owns.
