import { Gherkin, Given, it, layer, makeFeature, Then, When } from '@systemfsoftware/effect-gherkin-spec'
import { Effect } from 'effect'
import { expect } from 'vitest'
import { changeset, checkout, pushChangeset, run, sh, startBeta } from '../beta.js'
import { setupPnpmFixture } from '../fixture.js'
import { BINS_DIR, FIXTURE, RUNNER_BIN } from '../harness.js'
import { Session } from '../session.js'

const Feature = makeFeature({ it, layer })

const repoRoot = decodeURIComponent(new URL('../..', import.meta.url).pathname)

const refusalPhases = async (session: Session): Promise<void> => {
  await session.phase('a beta whose next version is already tagged', async (world) => {
    await setupPnpmFixture(world)
    await world.must(`mkdir -p ${RUNNER_BIN} && ln -sfn /opt/pnpm12/bin/pnpm ${RUNNER_BIN}/pnpm`)
    await startBeta(world)
    await pushChangeset(world, 'beta', 'break-alpha', changeset('@e2e/alpha', 'major', 'Alpha drops the old flag.'))
    await sh(world, 'git tag @e2e/alpha@v2.0.0-beta.0 && git push -q origin @e2e/alpha@v2.0.0-beta.0')
  })

  await session.phase('a version step that fails in the beta lane restores the workspace file', async (world) => {
    await checkout(world, 'beta')
    await world.write(`${FIXTURE}/.npmrc`, 'registry=http://127.0.0.1:9/\nfetch-retries=0\n')
    const failed = await world.exec(
      `PATH=/opt/pnpm12/bin:$PATH ${BINS_DIR}/version-management bump --running-branch beta`,
      { cwd: FIXTURE },
    )
    expect(failed.code).not.toBe(0)
    expect((await sh(world, 'git status --porcelain')).trim()).toBe('?? .npmrc')
    await sh(world, 'rm .npmrc')
  })

  await session.phase('the release workflow refuses the tagged version', async (world) => {
    const refused = await run(world, 'beta')

    expect(refused.results['reconcile']).toBe('failure')
    const printed = refused.jobs['reconcile']?.steps.map((step) => step.stderr).join('')
    expect(printed).toContain('VersionTagTaken: @e2e/alpha@v2.0.0-beta.0')
  })

  await session.phase('any other branch is refused', async (world) => {
    await checkout(world, 'main')
    const refused = await world.releaseRun({ 'ci-workflow': '' }, 'topic')

    expect(refused.results['plan']).toBe('failure')
    const printed = refused.jobs['plan']?.steps.map((step) => step.stderr).join('')
    expect(printed).toContain('release-branch-unknown, branch: topic')
  })
}

Feature('Releasing betas from the beta branch').body(({ scenario }) => {
  scenario(
    'beta refuses what it cannot release',
    Gherkin.Do.pipe(
      Given('a container world')('session', () =>
        Effect.promise(() =>
          Session.open({
            repoRoot,
            artifacts: `${repoRoot}e2e/.artifacts/${new Date().toISOString().replace(/[:.]/g, '-')}-beta-refusals`,
            filter: process.env['E2E_FILTER'],
            keep: process.env['E2E_KEEP'] === '1',
          })
        )),
      When('a beta release cannot go ahead')((s) =>
        Effect.promise(async () => {
          try {
            await refusalPhases(s.session)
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
