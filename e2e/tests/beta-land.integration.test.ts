import { Gherkin, Given, it, layer, makeFeature, Then, When } from '@systemfsoftware/effect-gherkin-spec'
import { Effect } from 'effect'
import { expect } from 'vitest'
import { github, maintain, releaseBetaMajor, sh } from '../beta.js'
import { Session } from '../session.js'

const Feature = makeFeature({ it, layer })

const repoRoot = decodeURIComponent(new URL('../..', import.meta.url).pathname)

const phases = async (session: Session): Promise<void> => {
  const landPulls = '[.[] | select(.head.ref == "changeset-release/land-beta") | .base.ref]'

  await session.phase('land opens a pull request holding no version output', async (world) => {
    await releaseBetaMajor(world)

    const landed = await maintain(world, 'land')

    expect(landed).toMatchObject({ code: 0 })
    expect(await github(world, '/pulls?state=open', landPulls)).toBe('["main"]')
    expect(await sh(world, 'git diff --name-only origin/main origin/changeset-release/land-beta')).toBe(
      '.changeset/break-alpha.md\n',
    )
    expect(await sh(world, 'git rev-list --count origin/main..origin/changeset-release/land-beta')).toBe('1\n')
  })

  await session.phase('landing again updates the same pull request', async (world) => {
    const landed = await maintain(world, 'land')

    expect(landed).toMatchObject({ code: 0 })
    expect(landed.stdout).toContain('updated pull request')
    expect(await github(world, '/pulls?state=open', landPulls)).toBe('["main"]')
  })
}

Feature('Landing the beta branch').body(({ scenario }) => {
  scenario(
    'land opens one pull request without version output',
    Gherkin.Do.pipe(
      Given('a container world')('session', () =>
        Effect.promise(() =>
          Session.open({
            repoRoot,
            artifacts: `${repoRoot}e2e/.artifacts/${new Date().toISOString().replace(/[:.]/g, '-')}-beta-land`,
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
