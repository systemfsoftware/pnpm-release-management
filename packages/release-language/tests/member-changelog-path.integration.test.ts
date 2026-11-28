import { Gherkin, Given, it, layer, makeFeature, Then } from '@systemfsoftware/effect-gherkin-spec'
import { memberChangelogPathOf, PackageName, PackageVersion, RelativePath } from '@systemfsoftware/release-language'
import { Effect } from 'effect'
import { expect } from 'vitest'

const Feature = makeFeature({ it, layer })

const version = PackageVersion.make('1.1.0')
const changelogDir = RelativePath.make('.changeset/changelogs')

Feature('A member changelog path joins the member directory to CHANGELOG.md').body(({ scenario }) => {
  scenario(
    'the root member changelog is at the repository root',
    Gherkin.Do.pipe(
      Given('a member whose directory is the repository root')('path', () =>
        Effect.sync(() =>
          memberChangelogPathOf(
            'repository',
            changelogDir,
            { name: PackageName.make('@e2e/single'), dir: RelativePath.make('.') },
            version,
          )
        )),
      Then('the changelog path is CHANGELOG.md, with no ./ prefix')((s) =>
        Effect.sync(() => {
          expect(s.path).toBe('CHANGELOG.md')
        })
      ),
    ),
  )

  scenario(
    'a nested member changelog stays beside the member',
    Gherkin.Do.pipe(
      Given('a member in its own directory')('path', () =>
        Effect.sync(() =>
          memberChangelogPathOf(
            'repository',
            changelogDir,
            { name: PackageName.make('@e2e/alpha'), dir: RelativePath.make('packages/alpha') },
            version,
          )
        )),
      Then('the changelog path joins that directory')((s) =>
        Effect.sync(() => {
          expect(s.path).toBe('packages/alpha/CHANGELOG.md')
        })
      ),
    ),
  )
})
