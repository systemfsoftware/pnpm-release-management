import { Gherkin, Given, it, layer, makeFeature, Then, When } from '@systemfsoftware/effect-gherkin-spec'
import { Effect } from 'effect'
import { expect } from 'vitest'
import { changeset, checkout, github, maintain, pushChangeset, releaseBetaMajor, releaseLocally, sh } from '../beta.js'
import { BINS_DIR, FIXTURE } from '../harness.js'
import { Session } from '../session.js'

const Feature = makeFeature({ it, layer })

const repoRoot = decodeURIComponent(new URL('../..', import.meta.url).pathname)

const phases = async (session: Session): Promise<void> => {
  await session.phase('a beta release, then releases on main', async (world) => {
    await releaseBetaMajor(world)
    await pushChangeset(world, 'main', 'fix-alpha', changeset('@e2e/alpha', 'patch', 'Alpha reads TOML.'))
    await pushChangeset(world, 'main', 'grow-beta', changeset('@e2e/beta', 'minor', 'Beta lists its files.'))
    await releaseLocally(world, 'main')
  })

  await session.phase('sync opens a pull request into beta keeping the higher of each version', async (world) => {
    await checkout(world, 'beta')

    const synced = await maintain(world, 'sync')

    expect(synced).toMatchObject({ code: 0 })
    expect((await sh(world, 'git branch --show-current')).trim()).toBe('beta')
    expect(await github(world, '/pulls?state=open', '[.[] | [.head.ref, .base.ref]]')).toContain(
      '["changeset-release/sync-beta","beta"]',
    )
    await checkout(world, 'changeset-release/sync-beta')
    expect(await sh(world, 'jq -r .version packages/alpha/package.json packages/beta/package.json')).toBe(
      '2.0.0-beta.0\n1.1.0\n',
    )
    expect(await sh(world, 'cat packages/alpha/CHANGELOG.md')).toContain('Alpha drops the old flag.')
    expect(await sh(world, 'cat packages/beta/CHANGELOG.md')).toContain('Beta lists its files.')
    expect(await sh(world, 'cat .changeset/ledger.yaml')).toContain('@e2e/alpha@2.0.0-beta.0')
    expect(await sh(world, 'cat .changeset/ledger.yaml')).toContain('@e2e/alpha@1.0.1')
  })

  await session.phase('the gate accepts the sync without a changeset', async (world) => {
    const gate = await world.exec(
      `${BINS_DIR}/changeset-management check origin/beta --target-branch beta ` +
        '--head-branch changeset-release/sync-beta',
      { cwd: FIXTURE },
    )

    expect(gate).toMatchObject({ code: 0 })
    expect(gate.stdout).toContain('a sync of the base branch')
  })
}

Feature('Keeping beta level with the base branch').body(({ scenario }) => {
  scenario(
    'sync keeps the higher version of each package',
    Gherkin.Do.pipe(
      Given('a container world')('session', () =>
        Effect.promise(() =>
          Session.open({
            repoRoot,
            artifacts: `${repoRoot}e2e/.artifacts/${new Date().toISOString().replace(/[:.]/g, '-')}-beta-sync`,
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
