# Concepts

Shared domain vocabulary for this project — entities, named processes, and status concepts with project-specific meaning. Seeded with core domain vocabulary, then accretes as ce-compound and ce-compound-refresh process learnings; direct edits are fine. Glossary only, not a spec or catch-all.

## Workspace

### Workspace member

A package the workspace declares as part of the repository's build and release unit. A member carries a manifest that names it and versions it. Only members are enumerated, versioned, or released; in a workspace (a `pnpm-workspace.yaml` with a `packages` key) the repository root is not a member even though it carries a manifest. In a single-package repository (no `packages` key) the root manifest, when it is named and not private, is the only member, and its directory is `.`.

### Hybrid member

A member that carries two identities: the workspace's own declaration and an npm manifest. The npm identity is what node-style resolution — type-aware linting, the TypeScript checker — uses to find the member. A member with only the workspace identity is invisible to those tools while the workspace's own checker still resolves it, so the two checkers disagree about the same file.

### Root manifest

The manifest at the repository root. It declares the repository's own metadata rather than a member's, and where the package manager is pnpm it holds the dependency graph that task-level resolution consults before any task in the workspace runs. In a workspace it may declare no version at all: each member moves on its own plan.

### Root-importer row

In a recursive package-manager workspace listing, the extra row describing the repository root rather than a member. It has no member directory, so its path relative to the root is empty — a value no member path can legitimately be.

### Release-age window

The minimum age a published dependency version must reach before the dependency resolver will accept it. A pin to a version younger than the window fails resolution for the whole workspace at once, because the root dependency graph is resolved before any task is dispatched.

## Change gate

### Gate strategy

How the changeset gate decides which publishable members a change touches: `turbo` asks the task graph which members' build inputs moved between the comparison base and head, while `paths` assigns each changed file to the member directory that contains it.

A repository picks one strategy in its release config. `paths` cannot see a build input that lives outside every member directory, which is why it is reserved for repositories that Turbo does not drive.

### Turbo-driven comparison

A comparison whose base and head revisions both hold a root Turbo config, so Turbo can produce change evidence for both sides. A pull request that adds or removes the config is not Turbo-driven, because Turbo cannot evaluate the side without one. The paths gate refuses a Turbo-driven comparison and names the `turbo` gate strategy as the fix.

## Versioning

### Intent

A pending note of one change to release. Its frontmatter names the members it affects and the bump each takes (major, minor, patch, or none), and its markdown body describes the change for readers of the changelog. A bump consumes every pending intent, records it in the ledger and removes it; a beta bump keeps the file until the version goes stable.

The body keeps its own block structure, paragraphs and lists included, so text assembled from several intents is joined as separate blocks, never inline.

### Version output

What a version bump writes: the new versions, each member's `CHANGELOG.md` section, the ledger entry naming the intents each version consumed, and the version surfaces. A release commit holds version output and nothing else, and the release step reads a version's GitHub Release notes from its changelog section.

### Beta channel

The prerelease line a push to `beta` releases. Its versions carry a prerelease tag, and its changes reach the base branch without its version output, so the base branch versions them again as stable.

## Flagged ambiguities

- "Root" always means the repository root. In a workspace the root manifest is not a member manifest; in a single-package repository it is the one member manifest. The root-importer row is never a member.
