import { Gherkin, Given, it, layer, makeFeature, Then, When } from '@systemfsoftware/effect-gherkin-spec'
import { Effect } from 'effect'
import { expect } from 'vitest'
import { maintain, releaseBetaMajor, sh } from '../beta.js'
import { BINS_DIR, FIXTURE } from '../harness.js'
import { Session } from '../session.js'

const Feature = makeFeature({ it, layer })

const repoRoot = decodeURIComponent(new URL('../..', import.meta.url).pathname)

const phases = async (session: Session): Promise<void> => {
  const check = `${BINS_DIR}/changeset-management check origin/main`

  await session.phase('beta merged straight into main is refused', async (world) => {
    await releaseBetaMajor(world)

    const direct = await world.exec(check, { cwd: FIXTURE })

    expect(direct.code).not.toBe(0)
    expect(`${direct.stdout}${direct.stderr}`).toContain('@e2e/alpha@2.0.0-beta.0')
  })

  await session.phase('the landing passes', async (world) => {
    await maintain(world, 'land')
    await sh(world, 'git checkout -q changeset-release/land-beta')

    expect(await world.exec(check, { cwd: FIXTURE })).toMatchObject({ code: 0 })
  })
}

Feature('Keeping prereleases off the base branch').body(({ scenario }) => {
  scenario(
    'the check refuses beta itself and passes the landing',
    Gherkin.Do.pipe(
      Given('a container world')('session', () =>
        Effect.promise(() =>
          Session.open({
            repoRoot,
            artifacts: `${repoRoot}e2e/.artifacts/${new Date().toISOString().replace(/[:.]/g, '-')}-beta-gate`,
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
