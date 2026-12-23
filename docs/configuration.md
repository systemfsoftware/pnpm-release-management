# Configuration

The `release.jsonc` keys, the versioning surfaces and the Turbo gate. The workflows and apps read this file from the repository root.

`release.jsonc` at the repository root. Every path is relative to the root.

A `packages` key in `pnpm-workspace.yaml` makes the repository a workspace: the
members are the packages its globs match, and the root is never a member. No
`pnpm-workspace.yaml`, or one carrying pnpm settings and catalogs only, makes it
a single package: the root manifest is the one member when it names the package
and is not `private: true`, and its member directory is `.`.

| Key                             | Default                     | Meaning                                                                     |
| ------------------------------- | --------------------------- | --------------------------------------------------------------------------- |
| `base`                          | required                    | branch the release PR targets                                               |
| `branch`                        | required                    | branch the release PR is opened from                                        |
| `changesetDir`                  | `.changeset`                | where pending intents live                                                  |
| `changelogDir`                  | `<changesetDir>/changelogs` | `registry` storage: where generated per-package changelogs are parked       |
| `versioning.strategy`           | pnpm                        | `surfaces` or `changesets`; omit it to let pnpm version                     |
| `versioning.manifest`           | —                           | `surfaces`: the JSON manifest that owns the version                         |
| `versioning.changelog`          | —                           | `surfaces`: the root changelog that receives the release summary            |
| `versioning.surfaces[]`         | `[]`                        | additional files rewritten on every bump                                    |
| `gate.strategy`                 | required                    | `turbo` (a task graph decides) or `paths` without a root Turbo config       |
| `gate.task`                     | `build`                     | `turbo`: the task whose inputs decide the changed packages                  |
| `distribution.launcherManifest` | —                           | required only for repositories that ship platform packages                  |
| `distribution.targets[]`        | —                           | `{ target, suffix, os, cpu, libc?, runner, bin }`                           |
| `legacyTags.tag` / `.through`   | —                           | release tags cut under an earlier scheme; see [Legacy tags](legacy-tags.md) |
| `privatePackages`               | `[]`                        | private packages to release; see [Packages outside npm](distribution.md)    |
| `pr.title` / `pr.body`          | built-in copy               | release PR copy                                                             |

Member changelogs follow `versioning.changelog.storage` in `pnpm-workspace.yaml`, read with
`pnpm config get`. Under `repository`, `bump` adds a `## <version>` section to each moved member's
`CHANGELOG.md`, above its earlier sections, and the release phase reads that section back. Under
`registry` or unset, `bump` parks one file per moved member under `changelogDir`, and the release
phase reads that file.

A surface is one of:

| `kind`  | Fields                                                                              | Example           |
| ------- | ----------------------------------------------------------------------------------- | ----------------- |
| `json`  | `path`, optional `package`                                                          | `package.json`    |
| `toml`  | `path` or `glob`, `header` (`[package]`, `[workspace.package]`), optional `package` | `Cargo.toml`      |
| `cargo` | `path`, optional `package`                                                          | `Cargo.toml`      |
| `nix`   | `path`, optional `package`                                                          | `nix/version.nix` |

`surfaces` versioning bumps the manifest, rewrites the version in every declared
surface, and appends the release summary to the root changelog. `changesets`
versioning drives the changesets libraries per package: the assembled release
plan decides each member's bump, workspace dependents move with it, and the
consumed intents are removed. The workspace root's `package.json` is not read, so
a private root with no `version` field versions like any other.

A `cargo` surface rewrites `[workspace.package] version` in the named manifest,
any workspace member that pins a literal `[package] version`, and every
workspace-member entry in the sibling `Cargo.lock` (registry and git
dependencies carry a `source` line and are left alone). Its optional `package`
names the workspace package whose bumped version the Cargo workspace follows;
it is required under `changesets` versioning, where there is no single version.

## Versioning with pnpm

Leave out `versioning.strategy` and pnpm plans the versions, writes each
package's `CHANGELOG.md`, records the consumed changesets in
`.changeset/ledger.yaml` and deletes them.

```jsonc
"versioning": {
  "surfaces": [{ "kind": "cargo", "path": "Cargo.toml", "package": "my-cli" }]
}
```

The version step refuses, leaving the tree as it was, unless:

- the `pnpm` on `PATH` is 12.9.0 or newer;
- `pnpm-workspace.yaml` sets `versioning.changelog.storage: repository`;
- every surface names the `package` whose version it follows;
- no changeset bumps a public package still at `0.0.0`. Publish its first
  version, then add changesets for it.

pnpm reads published versions from the npm registry, so the step needs to reach
it. The changeset check judges the release commit by its contents: each new
version has a ledger entry or depends on a package that has one, and nothing but
versions, changelogs, the ledger and the surfaces differs. It does not run pnpm
again, so it takes the version numbers, changelog text and ledger entries as
committed; review those in the release pull request.

`paths` classifies a change by the member directory it touches, so it is for
repositories without a root Turbo config. When the root holds `turbo.json` or
`turbo.jsonc` at both the base and the head of a comparison, the paths gate
refuses before classifying anything:

```text
paths gate refused: turbo.json makes turbo the source of change evidence — set "gate": { "strategy": "turbo" } in release.jsonc
```

A pull request that adds or removes the Turbo config is still decided by
`paths`, because Turbo cannot dry-run the side without one. Under `turbo` the
check reads the pin from the root importer's `turbo` devDependency in
`pnpm-lock.yaml` and fetches the one Turbo platform package for the runner
(`@turbo/<os>-<arch>`) at that version — from the lockfile entry's `tarball`
URL when pnpm wrote one, from the public npm registry otherwise — checks the
fetched bytes against the integrity the lockfile records for that package, and
requires the extracted binary's `--version` to print the pin. It runs that
binary with `TURBO_TELEMETRY_DISABLED=1`, so a verdict needs only the caller's
checkout: no `node_modules`, no install and no dev shell. A lockfile without
the root pin, or without an integrity for that platform package, refuses with
`turbo pin unusable:`; `turbo` must be a root devDependency.
