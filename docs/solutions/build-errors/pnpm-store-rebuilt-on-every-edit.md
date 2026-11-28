---
problem_type: build_error
---

# The pnpm Store Was Rebuilt on Every Edit

## Symptom

In a consumer whose dev shell sets `SANDBOX_PNPM_STORE`, `nix develop --command true` took 0.65 s on a clean tree and
39.5 s and 81.6 s after one-line edits to `README.md`. Each run built `<pname>-pnpm-store` again.

## Cause

`nix/lib/pnpm-store.nix` gave the store derivation the caller's whole `src`, usually the flake's `self`. A change to
any file in the repository changed the store's derivation, so every edit re-ran the full offline `pnpm install`.

## Fix

The store builds from `src` filtered to what a frozen offline install reads: `pnpm-lock.yaml`, `pnpm-workspace.yaml`,
the root `package.json`, `.npmrc`, `.pnpmfile.cjs`, the patch files `patchedDependencies` names and each workspace
project's `package.json`. `nix/lib/workspace-projects.nix` expands the workspace globs for both the store and
`mkPnpmWorkspacePackages`. A `src` that is a derivation is used whole. The filter uses `lib.cleanSourceWith`, not
`lib.fileset`, because callers pass `self` and filtered sources, which `lib.fileset.toSource` refuses as `root`.

With the fix the same consumer took 4.2-6.6 s after edits. Its store had the same files as the whole-tree store except
`v11/index.db`.

## Prevention

The `pnpm-store-ignores-sources` check builds the `file-deps` fixture with and without a source file. The store's
derivation must stay the same, the tarball build's must change, and the store must still build.
