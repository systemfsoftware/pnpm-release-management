---
"@systemfsoftware/changeset-engine": patch
"@systemfsoftware/version-engine": patch
---

The type declarations of `syncCell`, `newIntentCell` and `gateChangesCell` name their types instead of printing inferred unions, so each build of the packages emits the same declaration files.
