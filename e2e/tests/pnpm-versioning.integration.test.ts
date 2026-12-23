import { Gherkin, Given, it, layer, makeFeature, Then, When } from '@systemfsoftware/effect-gherkin-spec'
import { Effect } from 'effect'
import { expect } from 'vitest'
import { setupPnpmFixture } from '../fixture.js'
import {
  BINS_DIR,
  callerOutputs,
  FIXTURE,
  GITHUB_API_URL,
  GITHUB_TOKEN,
  REGISTRY,
  RUNNER_BIN,
  type World,
} from '../harness.js'
import { Session } from '../session.js'

const Feature = makeFeature({ it, layer })

const repoRoot = decodeURIComponent(new URL('../..', import.meta.url).pathname)

const PNPM12 = 'PATH=/opt/pnpm12/bin:$PATH'
const BUMP = `${BINS_DIR}/version-management bump`
const CHECK = `${BINS_DIR}/changeset-management check main`

const sh = async (world: World, command: string): Promise<string> =>
  (await world.must(command, { cwd: FIXTURE })).stdout

const versionsOf = async (world: World): Promise<string> =>
  (await sh(world, 'jq -r .version package.json packages/alpha/package.json packages/beta/package.json')).trim()

const changeset = (name: string, bump: string, summary: string): string =>
  `---\n"${name}": ${bump}\n---\n\n${summary}\n`

const onMain = async (world: World, intents: ReadonlyArray<readonly [string, string]>): Promise<void> => {
  await sh(world, 'git checkout -q -f main && git clean -qfd')
  for (const [slug, text] of intents) await world.write(`${FIXTURE}/.changeset/${slug}.md`, text)
  await sh(world, 'git add -A && git commit -q -m "chore: changesets" && git push -q origin main')
}

const freshCheckout = async (world: World): Promise<void> => {
  await sh(world, 'git fetch -q origin && git checkout -qf main && git reset -q --hard origin/main && git clean -qfd')
}

const releaseCommitPasses = async (world: World): Promise<void> => {
  await sh(
    world,
    'git checkout -q -B changeset-release/main && git add -A && git commit -q -m "chore(release): versions"',
  )
  const gate = await world.exec(CHECK, { cwd: FIXTURE })
  expect(`${gate.stdout}${gate.stderr}`).toContain('released by a verified release commit')
  expect(gate.code).toBe(0)
}

const refusalPhases = async (session: Session): Promise<void> => {
  await session.phase('a pnpm-versioned workspace with 1.0.0 on npm', async (world) => {
    await setupPnpmFixture(world)
    await onMain(world, [
      ['fix-alpha', changeset('@e2e/alpha', 'patch', 'Alpha stops dropping rows.')],
    ])
  })

  await session.phase('pnpm 11 is refused and nothing changes', async (world) => {
    const refused = await world.exec(BUMP, { cwd: FIXTURE })
    expect(refused.code).not.toBe(0)
    expect(`${refused.stdout}${refused.stderr}`).toContain('VersionPnpmTooOld: found=11.27.0 required=12.9.0')
    expect(await sh(world, 'git status --porcelain')).toBe('')
  })

  await session.phase('a registry that does not answer leaves the tree as it was', async (world) => {
    await world.write(`${FIXTURE}/.npmrc`, 'registry=http://127.0.0.1:9/\nfetch-retries=0\n')
    const failed = await world.exec(`${PNPM12} ${BUMP}`, { cwd: FIXTURE })
    expect(failed.code).not.toBe(0)
    expect(`${failed.stdout}${failed.stderr}`).toContain('PnpmFailed: command=pnpm version -r --no-git-checks')
    expect((await sh(world, 'git status --porcelain')).trim()).toBe('?? .npmrc')
    await sh(world, 'rm .npmrc')
  })
}

const phases = async (session: Session): Promise<void> => {
  await session.phase('a pnpm-versioned workspace with three changesets', async (world) => {
    await setupPnpmFixture(world)
    await onMain(world, [
      ['fix-alpha', changeset('@e2e/alpha', 'patch', 'Alpha stops dropping rows.')],
      ['feat-alpha', changeset('@e2e/alpha', 'minor', 'Alpha reads TOML.')],
      ['root', changeset('@e2e/root', 'patch', 'The repository gains a script.')],
    ])
  })

  await session.phase('pnpm versions what the changesets name, and nothing in range', async (world) => {
    await sh(world, `${PNPM12} ${BUMP}`)

    expect(await versionsOf(world)).toBe('1.0.1\n1.1.0\n1.0.0')
    const changelog = await sh(world, 'cat packages/alpha/CHANGELOG.md')
    expect(changelog).toContain('Alpha reads TOML.')
    expect(changelog).toContain('Alpha stops dropping rows.')
    expect(changelog.match(/^## /gm)).toHaveLength(1)
    expect(await sh(world, 'cat Cargo.toml')).toContain('version = "1.1.0"')
    expect(await sh(world, 'awk \'/name = "core"/{getline; print}\' Cargo.lock')).toContain('1.1.0')
    expect((await sh(world, 'ls .changeset')).trim().split('\n').sort()).toEqual(['README.md', 'ledger.yaml'])
  })

  await session.phase('the gate accepts the commit pnpm wrote', releaseCommitPasses)

  await session.phase('a breaking change releases the dependent, with no ledger entry of its own', async (world) => {
    await onMain(world, [['break-alpha', changeset('@e2e/alpha', 'major', 'Alpha drops the old flag.')]])
    await sh(world, 'git rm -q .changeset/fix-alpha.md .changeset/feat-alpha.md .changeset/root.md')
    await sh(world, 'git commit -q -m "chore: keep the breaking change only" && git push -q origin main')

    await sh(world, `${PNPM12} ${BUMP}`)

    expect(await versionsOf(world)).toBe('1.0.0\n2.0.0\n1.0.1')
    await releaseCommitPasses(world)
  })
}

const releaseConfig = (listed: string): string =>
  `{ "base": "main", "branch": "changeset-release/main", "versioning": {}, "gate": { "strategy": "paths" }, "privatePackages": ["${listed}"] }\n`

const privateManifest = (name: string): string => `{ "name": "${name}", "version": "0.0.0", "private": true }\n`

const statusOf = async (world: World, url: string): Promise<string> =>
  (await sh(world, `curl -s -o /dev/null -w '%{http_code}' -H 'authorization: Bearer ${GITHUB_TOKEN}' '${url}'`)).trim()

const workflowPhases = async (session: Session): Promise<void> => {
  await session.phase('a pnpm-versioned workspace with a breaking changeset on main', async (world) => {
    await setupPnpmFixture(world)
    await world.write(`${FIXTURE}/release.jsonc`, releaseConfig('@e2e/tool'))
    await world.write(`${FIXTURE}/packages/tool/package.json`, privateManifest('@e2e/tool'))
    await world.write(`${FIXTURE}/packages/internal/package.json`, privateManifest('@e2e/internal'))
    await sh(world, 'git add -A && git commit -q -m "chore: two private packages" && git push -q origin main')
    await onMain(world, [
      ['break-alpha', changeset('@e2e/alpha', 'major', 'Alpha drops the old flag.')],
      ['tool', changeset('@e2e/tool', 'minor', 'The tool gains a command.')],
      ['internal', changeset('@e2e/internal', 'minor', 'The internal helper changes.')],
    ])
  })

  await session.phase('a listed name that is not a private package is refused by name', async (world) => {
    await world.write(`${FIXTURE}/release.jsonc`, releaseConfig('@e2e/alpha'))
    const refused = await world.exec(`${BINS_DIR}/github-release-management plan`, { cwd: FIXTURE })
    expect(refused.code).not.toBe(0)
    expect(`${refused.stdout}${refused.stderr}`).toContain('private-package-unknown, package: @e2e/alpha')
    await sh(world, 'git checkout -q release.jsonc')
  })

  await session.phase('the release workflow opens the release PR and reports the version phase', async (world) => {
    await world.must(`mkdir -p ${RUNNER_BIN} && ln -sfn /opt/pnpm12/bin/pnpm ${RUNNER_BIN}/pnpm`)
    await freshCheckout(world)

    const run = await world.releaseRun({ 'ci-workflow': '' })

    expect(callerOutputs('release.yml', run.jobs)['phase']).toBe('version')
  })

  await session.phase('merging it releases what pnpm versioned, and uploads no private package', async (world) => {
    await freshCheckout(world)
    await sh(world, 'git merge -q --no-edit origin/changeset-release/main && git push -q origin HEAD:main')

    const run = await world.releaseRun({ 'npm-publish': 'true', 'ci-workflow': '' })

    expect(run.results).toEqual({ plan: 'success', publish: 'success', release: 'success', reconcile: 'success' })
    expect(callerOutputs('release.yml', run.jobs)['phase']).toBe('release')
    const tags = await sh(world, 'git ls-remote --tags origin')
    expect(tags).toContain('refs/tags/@e2e/alpha@v2.0.0')
    expect(tags).toContain('refs/tags/@e2e/beta@v1.0.1')
    expect(tags).toContain('refs/tags/@e2e/tool@v0.1.0')
    expect(tags).not.toContain('@e2e/internal@')
    const releaseOfTool = `${GITHUB_API_URL}/repos/admin/fixture/releases/tags/%40e2e%2Ftool%40v0.1.0`
    expect(await statusOf(world, releaseOfTool)).toBe('200')
    expect(await statusOf(world, `${REGISTRY}/@e2e%2falpha/2.0.0`)).toBe('200')
    expect(await statusOf(world, `${REGISTRY}/@e2e%2ftool/0.1.0`)).toBe('404')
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

Feature('Versioning with pnpm').body(({ scenario }) => {
  scenario(
    'a version step that cannot run leaves the tree as it was',
    Gherkin.Do.pipe(
      Given('a container world')('session', () => openSession('pnpm-refusals')),
      When('the version step runs')((s) =>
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
    'pnpm plans and writes the versions, and the gate accepts what it wrote',
    Gherkin.Do.pipe(
      Given('a container world')('session', () => openSession('pnpm-versioning')),
      When('a maintainer versions pending changesets')((s) =>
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

  scenario(
    'the release workflow releases what pnpm versioned',
    Gherkin.Do.pipe(
      Given('a container world')('session', () => openSession('pnpm-workflow')),
      When('the release workflow runs on each push')((s) =>
        Effect.promise(async () => {
          try {
            await workflowPhases(s.session)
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
