---
problem_type: build_error
---

# The Default Dev Shell Rebuilt the Release Apps on Every Edit

## Symptom

In a checkout that had `node_modules` already installed, `nix develop --command` on the workspace root took over six
minutes after any edit: `nix develop ../.. --command pnpm exec vitest run tests/release-tag.integration.test.ts` was
still building the shell when it was stopped. The dry run named five derivations: `changeset-management`,
`version-management`, `github-release-management`, `release-tools` and the shell itself.

## Cause

`devShells.<system>.default` held `release-tools`, `sandbox`, `bendtt` and the pnpm store, and all four build from
`src = self`. A change to any file in the repository therefore changed the shell's inputs, so every `nix develop
--command <anything>` first built the three CLI apps (`pnpm install` from the mitm cache, then `deno compile`) before
running the command. The workflows never needed them on the shell's `PATH`: they run the binaries of a separately
built `release-tools` by absolute path.

## Fix

The default shell keeps only tools that do not build this repository's source: `dprint`, `comment-checker-bwrap`,
node, pnpm, deno and Bend. A new `.#apps` shell holds `release-tools`, `sandbox` and `SANDBOX_PNPM_STORE`, and
`sandbox.yml` enters it (`nix develop .#apps --command sandbox …`). The cache push also builds
`devShells.<system>.apps.inputDerivation`.

Measured on the same checkout at load average 58-72 on 22 cores: after an edit, the default shell opened in 6 s and
the same test through it passed 5 of 5 in 11 s.

## Prevention

Nothing new checks this. The `ci` shell's comment already stated the rule for that shell ("a change would rebuild them
on every run"), and this release applied the same rule to `default`: a shell that every test and lint command enters
must not contain an output of this repository's own source. Add such an output to `.#apps`, or to the derivation that
runs it, never to `default`.
