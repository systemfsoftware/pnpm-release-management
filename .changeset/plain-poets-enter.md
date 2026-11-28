---
"@systemfsoftware/git-hooks-engine": patch
---

The staged format step runs `dprint` from PATH instead of `./bin/dprint`, so a repository must put `dprint` on PATH (its dev shell does) for the staged checks to format.
