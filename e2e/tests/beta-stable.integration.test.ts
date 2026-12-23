import { Gherkin, Given, it, layer, makeFeature, Then, When } from '@systemfsoftware/effect-gherkin-spec'
import { Effect } from 'effect'
import { expect } from 'vitest'
import { maintain, pushFile, releaseBetaMajor, releaseLocally, sh } from '../beta.js'
import { Session } from '../session.js'

const Feature = makeFeature({ it, layer })

const repoRoot = decodeURIComponent(new URL('../..', import.meta.url).pathname)

const phases = async (session: Session): Promise<void> => {
  await session.phase('a beta with a release and an edited manifest is landed', async (world) => {
    await releaseBetaMajor(world)
    const edited = await sh(world, `jq '.engines = {"node": ">=20"}' packages/alpha/package.json`)
    await pushFile(world, 'beta', 'packages/alpha/package.json', edited.trim())
    await maintain(world, 'land')
  })

  await session.phase('main releases stable versions', async (world) => {
    await sh(world, 'git checkout -q main && git merge -q --no-edit origin/changeset-release/land-beta')
    await sh(world, 'git push -q origin main')

    await releaseLocally(world, 'main')

    expect(await sh(world, 'jq -r .version packages/alpha/package.json packages/beta/package.json')).toBe(
      '2.0.0\n1.0.1\n',
    )
    expect(await sh(world, 'jq -r .engines.node packages/alpha/package.json')).toBe('>=20\n')
  })
}

Feature('Releasing what a beta landed').body(({ scenario }) => {
  scenario(
    'the landed changes release as stable versions and keep manifest edits',
    Gherkin.Do.pipe(
      Given('a container world')('session', () =>
        Effect.promise(() =>
          Session.open({
            repoRoot,
            artifacts: `${repoRoot}e2e/.artifacts/${new Date().toISOString().replace(/[:.]/g, '-')}-beta-stable`,
            filter: process.env['E2E_FILTER'],
            keep: process.env['E2E_KEEP'] === '1',
          })
        )),
      When('the maintainer runs the command')((s) =>
        Effect.promise(async () => {
          try {
            await phases(s.session)
          } finally {
            await s.session.close()
          }
        })
      ),
      Then('every phase reports success')((s) => {
        expect(s.session.failed).toBe(false)
      }),
    ),
  )
})
