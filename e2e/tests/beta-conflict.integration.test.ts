import { Gherkin, Given, it, layer, makeFeature, Then, When } from '@systemfsoftware/effect-gherkin-spec'
import { Effect } from 'effect'
import { expect } from 'vitest'
import { checkout, github, maintain, pushFile, releaseBetaMajor, sh } from '../beta.js'
import { FIXTURE } from '../harness.js'
import { Session } from '../session.js'

const Feature = makeFeature({ it, layer })

const repoRoot = decodeURIComponent(new URL('../..', import.meta.url).pathname)

const phases = async (session: Session): Promise<void> => {
  await session.phase('both branches edit the same source line', async (world) => {
    await releaseBetaMajor(world)
    await pushFile(world, 'beta', 'packages/alpha/index.js', "export const alpha = 'beta'")
    await pushFile(world, 'main', 'packages/alpha/index.js', "export const alpha = 'main'")
  })

  await session.phase('land names the conflicting path', async (world) => {
    await checkout(world, 'beta')

    const stopped = await maintain(world, 'land')

    expect(stopped.code).not.toBe(0)
    expect(`${stopped.stdout}${stopped.stderr}`).toContain('beta-merge-conflict, paths: packages/alpha/index.js')
    const early = await maintain(world, 'land')
    expect(`${early.stdout}${early.stderr}`).toContain('beta-merge-unfinished')
  })

  await session.phase('running land again after the resolution opens the pull request', async (world) => {
    await world.write(`${FIXTURE}/packages/alpha/index.js`, "export const alpha = 'both'")
    await sh(world, 'git add -A && git commit -q --no-edit')

    const landed = await maintain(world, 'land')

    expect(landed).toMatchObject({ code: 0 })
    expect(await github(world, '/pulls?state=open', '[.[] | .head.ref]')).toContain('changeset-release/land-beta')
    await sh(world, 'git fetch -qp origin')
    expect((await sh(world, 'git rev-list --count origin/main..origin/changeset-release/land-beta')).trim()).toBe('1')
    expect(await sh(world, 'git show origin/changeset-release/land-beta:packages/alpha/index.js')).toContain("'both'")
  })
}

Feature('Landing a beta that conflicts with the base branch').body(({ scenario }) => {
  scenario(
    'land stops on a source conflict and continues once it is resolved',
    Gherkin.Do.pipe(
      Given('a container world')('session', () =>
        Effect.promise(() =>
          Session.open({
            repoRoot,
            artifacts: `${repoRoot}e2e/.artifacts/${new Date().toISOString().replace(/[:.]/g, '-')}-beta-conflict`,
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
