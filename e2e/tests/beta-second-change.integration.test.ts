import { Gherkin, Given, it, layer, makeFeature, Then, When } from '@systemfsoftware/effect-gherkin-spec'
import { Effect } from 'effect'
import { expect } from 'vitest'
import { changeset, checkout, pushChangeset, run, sh, startBeta, versionOn } from '../beta.js'
import { setupPnpmFixture } from '../fixture.js'
import { RUNNER_BIN } from '../harness.js'
import { Session } from '../session.js'

const Feature = makeFeature({ it, layer })

const repoRoot = decodeURIComponent(new URL('../..', import.meta.url).pathname)

const secondChangePhases = async (session: Session): Promise<void> => {
  await session.phase('a beta with one prerelease out', async (world) => {
    await setupPnpmFixture(world)
    await world.must(`mkdir -p ${RUNNER_BIN} && ln -sfn /opt/pnpm12/bin/pnpm ${RUNNER_BIN}/pnpm`)
    await startBeta(world)
    await pushChangeset(world, 'beta', 'break-alpha', changeset('@e2e/alpha', 'major', 'Alpha drops the old flag.'))
    await run(world, 'beta')
    await checkout(world, 'beta')
    await sh(world, 'git merge -q --no-edit origin/changeset-release/beta && git push -q origin beta')
    await run(world, 'beta')
  })

  await session.phase('a second beta change bumps only what changed', async (world) => {
    const dependent = await versionOn(world, 'beta', 'beta')
    await pushChangeset(world, 'beta', 'fix-beta', changeset('@e2e/alpha', 'patch', 'Alpha reads TOML.'))

    await run(world, 'beta')

    expect(await versionOn(world, 'changeset-release/beta', 'alpha')).toBe('2.0.0-beta.1')
    expect(await versionOn(world, 'changeset-release/beta', 'beta')).toBe(dependent)
  })
}

Feature('Releasing betas from the beta branch').body(({ scenario }) => {
  scenario(
    'a later beta change raises the beta number',
    Gherkin.Do.pipe(
      Given('a container world')('session', () =>
        Effect.promise(() =>
          Session.open({
            repoRoot,
            artifacts: `${repoRoot}e2e/.artifacts/${new Date().toISOString().replace(/[:.]/g, '-')}-beta-second-change`,
            filter: process.env['E2E_FILTER'],
            keep: process.env['E2E_KEEP'] === '1',
          })
        )),
      When('beta releases twice')((s) =>
        Effect.promise(async () => {
          try {
            await secondChangePhases(s.session)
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
