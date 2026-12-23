import { Gherkin, Given, it, layer, makeFeature, Then, When } from '@systemfsoftware/effect-gherkin-spec'
import { Effect } from 'effect'
import { expect } from 'vitest'
import { changeset, checkout, distTags, github, pushChangeset, run, sh, startBeta } from '../beta.js'
import { setupPnpmFixture } from '../fixture.js'
import { RUNNER_BIN } from '../harness.js'
import { Session } from '../session.js'

const Feature = makeFeature({ it, layer })

const repoRoot = decodeURIComponent(new URL('../..', import.meta.url).pathname)

const prereleasePhases = async (session: Session): Promise<void> => {
  await session.phase('a release PR for a breaking change on beta', async (world) => {
    await setupPnpmFixture(world)
    await world.must(`mkdir -p ${RUNNER_BIN} && ln -sfn /opt/pnpm12/bin/pnpm ${RUNNER_BIN}/pnpm`)
    await startBeta(world)
    await pushChangeset(world, 'beta', 'break-alpha', changeset('@e2e/alpha', 'major', 'Alpha drops the old flag.'))
    await run(world, 'beta')
  })

  await session.phase('merging it publishes a prerelease that latest does not point at', async (world) => {
    await checkout(world, 'beta')
    await sh(world, 'git merge -q --no-edit origin/changeset-release/beta && git push -q origin beta')

    const released = await run(world, 'beta')

    expect(released.results['publish']).toBe('success')
    expect(released.results['release']).toBe('success')
    expect(await distTags(world)).toBe('{"beta":"2.0.0-beta.0","latest":"1.0.0"}')
    expect(await github(world, '/releases/tags/%40e2e%2Falpha%40v2.0.0-beta.0', '.prerelease')).toBe('true')
    expect(await github(world, '/releases/latest', '.tag_name // .message')).not.toContain('beta')
  })
}

Feature('Releasing betas from the beta branch').body(({ scenario }) => {
  scenario(
    'a merged beta release is a prerelease',
    Gherkin.Do.pipe(
      Given('a container world')('session', () =>
        Effect.promise(() =>
          Session.open({
            repoRoot,
            artifacts: `${repoRoot}e2e/.artifacts/${new Date().toISOString().replace(/[:.]/g, '-')}-beta-prerelease`,
            filter: process.env['E2E_FILTER'],
            keep: process.env['E2E_KEEP'] === '1',
          })
        )),
      When('beta releases')((s) =>
        Effect.promise(async () => {
          try {
            await prereleasePhases(s.session)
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
