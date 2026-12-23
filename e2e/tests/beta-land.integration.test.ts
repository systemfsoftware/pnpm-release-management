import { Gherkin, Given, it, layer, makeFeature, Then, When } from '@systemfsoftware/effect-gherkin-spec'
import { Effect } from 'effect'
import { expect } from 'vitest'
import { checkout, github, maintain, pushFile, releaseBetaMajor, run, sh, versionOn } from '../beta.js'
import { BINS_DIR, FIXTURE } from '../harness.js'
import { Session } from '../session.js'

const Feature = makeFeature({ it, layer })

const repoRoot = decodeURIComponent(new URL('../..', import.meta.url).pathname)

const phases = async (session: Session): Promise<void> => {
  const landPulls = '[.[] | select(.head.ref == "changeset-release/land-beta") | .base.ref]'

  await session.phase('a beta with a release and an edited manifest', async (world) => {
    await releaseBetaMajor(world)
    const manifest = (await sh(world, 'jq \'.engines = {"node": ">=20"}\' packages/alpha/package.json')).trim()
    await pushFile(world, 'beta', 'packages/alpha/package.json', manifest)
  })

  await session.phase('land opens a pull request holding no version output', async (world) => {
    await checkout(world, 'beta')

    const landed = await maintain(world, 'land')

    expect(landed).toMatchObject({ code: 0 })
    expect(await github(world, '/pulls?state=open', landPulls)).toBe('["main"]')
    await sh(world, 'git fetch -qp origin')
    expect(await versionOn(world, 'changeset-release/land-beta', 'alpha')).toBe('1.0.0')
    expect(await versionOn(world, 'changeset-release/land-beta', 'beta')).toBe('1.0.0')
    expect((await sh(world, 'git diff --name-only origin/main origin/changeset-release/land-beta')).trim()).toBe(
      '.changeset/break-alpha.md\npackages/alpha/package.json',
    )
    expect((await sh(world, 'git rev-list --count origin/main..origin/changeset-release/land-beta')).trim()).toBe('1')
  })

  await session.phase('landing again updates the same pull request', async (world) => {
    await checkout(world, 'beta')

    const landed = await maintain(world, 'land')

    expect(landed).toMatchObject({ code: 0 })
    expect(`${landed.stdout}${landed.stderr}`).toContain('updated pull request')
    expect(await github(world, '/pulls?state=open', landPulls)).toBe('["main"]')
  })

  await session.phase('the gate refuses beta itself and passes the landing', async (world) => {
    await checkout(world, 'beta')
    const direct = await world.exec(`${BINS_DIR}/changeset-management check origin/main`, { cwd: FIXTURE })
    expect(direct.code).not.toBe(0)
    expect(`${direct.stdout}${direct.stderr}`).toContain('@e2e/alpha@2.0.0-beta.0')

    await checkout(world, 'changeset-release/land-beta')
    const gate = await world.exec(`${BINS_DIR}/changeset-management check origin/main`, { cwd: FIXTURE })
    expect(gate).toMatchObject({ code: 0 })
  })

  await session.phase('main releases the landed changes as stable versions', async (world) => {
    await checkout(world, 'main')
    await sh(world, 'git merge -q --no-edit origin/changeset-release/land-beta && git push -q origin main')

    await run(world, 'main')

    expect(await versionOn(world, 'changeset-release/main', 'alpha')).toBe('2.0.0')
    expect(await versionOn(world, 'changeset-release/main', 'beta')).toBe('1.0.1')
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
