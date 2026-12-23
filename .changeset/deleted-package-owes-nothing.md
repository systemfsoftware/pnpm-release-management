---
"@systemfsoftware/release-language": minor
"@systemfsoftware/changeset-engine": minor
"@systemfsoftware/changeset-management": minor
---

The changeset check no longer counts a release as dropped for a package the same change deletes from the workspace. A changeset naming a deleted and a living package still owes the living one, and a live changeset naming a deleted package stays refused.
