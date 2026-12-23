import { Gherkin, Given, it, layer, makeFeature, Then, When } from '@systemfsoftware/effect-gherkin-spec'
import { Effect } from 'effect'
import { expect } from 'vitest'
import { setupPnpmFixture } from '../fixture.js'
import {
  BINS_DIR,
  FIXTURE,
  GITHUB_API_URL,
  GITHUB_TOKEN,
  REGISTRY,
  RUNNER_BIN,
  type WorkflowRun,
  type World,
} from '../harness.js'
import { Session } from '../session.js'

const Feature = makeFeature({ it, layer })

const repoRoot = decodeURIComponent(new URL('../..', import.meta.url).pathname)

const sh = async (world: World, command: string): Promise<string> =>
  (await world.must(command, { cwd: FIXTURE })).stdout

const changeset = (name: string, bump: string, summary: string): string =>
  `---\n"${name}": ${bump}\n---\n\n${summary}\n`

const checkout = async (world: World, branch: string): Promise<void> => {
  await sh(
    world,
    `git fetch -qp origin && git checkout -qf -B ${branch} origin/${branch} && git clean -qfd`,
  )
}

const pushChangeset = async (world: World, branch: string, slug: string, text: string): Promise<void> => {
  await checkout(world, branch)
  await world.write(`${FIXTURE}/.changeset/${slug}.md`, text)
  await sh(world, `git add -A && git commit -q -m "feat: ${slug}" && git push -q origin ${branch}`)
}

const startBeta = async (world: World): Promise<void> => {
  await checkout(world, 'main')
  await sh(world, 'git push -qf origin main:refs/heads/beta')
}

const run = async (world: World, branch: string): Promise<WorkflowRun> => {
  await checkout(world, branch)
  return world.releaseRun({ 'ci-workflow': '', 'npm-publish': 'true' }, branch)
}

const versionOn = async (world: World, ref: string, name: string): Promise<string> =>
  (await sh(world, `git fetch -qp origin && git show origin/${ref}:packages/${name}/package.json | jq -r .version`))
    .trim()

const github = async (world: World, path: string, filter: string): Promise<string> =>
  (await sh(
    world,
    `curl -sS -H 'authorization: Bearer ${GITHUB_TOKEN}' '${GITHUB_API_URL}/repos/admin/fixture${path}' | jq -c '${filter}'`,
  )).trim()

const distTags = async (world: World): Promise<string> =>
  (await sh(world, `curl -sS '${REGISTRY}/@e2e%2falpha' | jq -Sc '."dist-tags"'`)).trim()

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
    const gate = await world.exec(`${BINS_DIR}/changeset-management check origin/beta`, { cwd: FIXTURE })
    expect(`${gate.stdout}${gate.stderr}`).toContain('released by a verified release commit')
    expect(gate.code).toBe(0)
  })
}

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

  await session.phase('a second beta change bumps only what changed', async (world) => {
    const dependent = await versionOn(world, 'beta', 'beta')
    await pushChangeset(world, 'beta', 'fix-beta', changeset('@e2e/alpha', 'patch', 'Alpha reads TOML.'))

    await run(world, 'beta')

    expect(await versionOn(world, 'changeset-release/beta', 'alpha')).toBe('2.0.0-beta.1')
    expect(await versionOn(world, 'changeset-release/beta', 'beta')).toBe(dependent)
  })
}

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

const openSession = (label: string): Effect.Effect<Session> =>
  Effect.promise(() =>
    Session.open({
      repoRoot,
      artifacts: `${repoRoot}e2e/.artifacts/${new Date().toISOString().replace(/[:.]/g, '-')}-${label}`,
      filter: process.env['E2E_FILTER'],
      keep: process.env['E2E_KEEP'] === '1',
    })
  )

Feature('Releasing betas from the beta branch').body(({ scenario }) => {
  scenario(
    'beta refuses what it cannot release',
    Gherkin.Do.pipe(
      Given('a container world')('session', () => openSession('beta-refusals')),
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

  scenario(
    'a merged beta release is a prerelease',
    Gherkin.Do.pipe(
      Given('a container world')('session', () => openSession('beta-prerelease')),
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

  scenario(
    'beta keeps its own release PR beside the one on main',
    Gherkin.Do.pipe(
      Given('a container world')('session', () => openSession('beta')),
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
