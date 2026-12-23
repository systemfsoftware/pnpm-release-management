---
"@systemfsoftware/release-language": minor
"@systemfsoftware/process-adapter": minor
"@systemfsoftware/changeset-engine": minor
"@systemfsoftware/changeset-management": minor
"@systemfsoftware/github-release-engine": minor
"@systemfsoftware/github-release-management": minor
---

`github-release-management beta sync` opens a pull request into `beta` instead of leaving commits to push, so it works
where `beta` takes changes only through pull requests. `changeset-management check` accepts that pull request without a
changeset when it holds the merge of the base branch and the higher version of each package.
