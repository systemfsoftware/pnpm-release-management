import { Gherkin, Given, it, layer, makeFeature, Then, When } from '@systemfsoftware/effect-gherkin-spec'
import { Effect } from 'effect'
import { expect } from 'vitest'
import { changeset, checkout, github, pushChangeset, run, sh, startBeta, versionOn } from '../beta.js'
import { setupPnpmFixture } from '../fixture.js'
import { BINS_DIR, FIXTURE, RUNNER_BIN } from '../harness.js'
import { Session } from '../session.js'

const Feature = makeFeature({ it, layer })

const repoRoot = decodeURIComponent(new URL('../..', import.meta.url).pathname)

const betaPhases = async (session: Session): Promise<void> => {
  await session.phase('a breaking change on beta, and a fix on main', async (world) => {
    await setupPnpmFixture(world)
    await world.must(`mkdir -p ${RUNNER_BIN} && ln -sfn /opt/pnpm12/bin/pnpm ${RUNNER_BIN}/pnpm`)
    await startBeta(world)
    await pushChangeset(world, 'beta', 'break-alpha', changeset('@e2e/alpha', 'major', 'Alpha drops the old flag.'))
    await pushChangeset(world, 'main', 'fix-alpha', changeset('@e2e/alpha', 'patch', 'Alpha stops dropping rows.'))
  })

  await session.phase('each branch gets its own release PR', async (world) => {
    await run(world, 'beta')
    await run(world, 'main')

    expect(await versionOn(world, 'changeset-release/beta', 'alpha')).toBe('2.0.0-beta.0')
    expect(await versionOn(world, 'changeset-release/main', 'alpha')).toBe('1.0.1')
    expect(await github(world, '/pulls', '[.[] | [.base.ref, .head.ref]] | sort')).toBe(
      '[["beta","changeset-release/beta"],["main","changeset-release/main"]]',
    )
    expect(await sh(world, 'git diff origin/beta origin/changeset-release/beta -- pnpm-workspace.yaml')).toBe('')
  })

  await session.phase('the gate accepts the beta release commit', async (world) => {
    await checkout(world, 'changeset-release/beta')
    const gate = await world.exec(`${BINS_DIR}/changeset-management check origin/beta --target-branch beta`, {
      cwd: FIXTURE,
    })
    expect(`${gate.stdout}${gate.stderr}`).toContain('released by a verified release commit')
    expect(gate.code).toBe(0)
  })
}

Feature('Releasing betas from the beta branch').body(({ scenario }) => {
  scenario(
    'beta keeps its own release PR beside the one on main',
    Gherkin.Do.pipe(
      Given('a container world')('session', () =>
        Effect.promise(() =>
          Session.open({
            repoRoot,
            artifacts: `${repoRoot}e2e/.artifacts/${new Date().toISOString().replace(/[:.]/g, '-')}-beta`,
            filter: process.env['E2E_FILTER'],
            keep: process.env['E2E_KEEP'] === '1',
          })
        )),
      When('both branches release')((s) =>
        Effect.promise(async () => {
          try {
            await betaPhases(s.session)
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
