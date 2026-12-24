import { Gherkin, Given, it, layer, makeFeature, Then, When } from '@systemfsoftware/effect-gherkin-spec'
import { Effect } from 'effect'
import * as S from 'effect/Schema'
import { expect } from 'vitest'
import { bump, setupPublishedFixture, setupPublishingFixture } from '../fixture.js'
import { FIXTURE, REGISTRY, type World } from '../harness.js'
import { Session } from '../session.js'
import { Release } from './__fixtures__/pipeline.schema.js'

const Feature = makeFeature({ it, layer })

const repoRoot = decodeURIComponent(new URL('../..', import.meta.url).pathname)
const artifactsFor = (label: string): string =>
  `${repoRoot}e2e/.artifacts/${new Date().toISOString().replace(/[:.]/g, '-')}-${label}`

const NPM_PUBLISH = { 'npm-publish': 'true', 'ci-workflow': '' }
const BETA_REFUSED = '/tmp/registry-refuses-beta'
const RELEASE_BRANCH = 'origin/changeset-release/main'

const npmStatus = async (world: World, name: string, version: string): Promise<string> =>
  (await world.must(`curl -s -o /dev/null -w '%{http_code}' ${REGISTRY}/${name.replace('/', '%2f')}/${version}`))
    .stdout.trim()

const remoteTags = async (world: World): Promise<string> =>
  (await world.must('git ls-remote --tags origin', { cwd: FIXTURE })).stdout

const commitAndPush = async (world: World, subject: string): Promise<void> => {
  await world.must(`git add -A && git commit -q -m "${subject}" && git push -q origin HEAD:main`, { cwd: FIXTURE })
}

// A runner starts every run from a fresh checkout of the pushed commit.
const freshCheckout = async (world: World): Promise<void> => {
  await world.must(
    'git fetch -q origin && git checkout -qf main && git reset -q --hard origin/main && git clean -qfd',
    { cwd: FIXTURE },
  )
}

const addIntents = async (world: World, slug: string): Promise<void> => {
  for (const member of ['alpha', 'beta']) {
    const created = await world.tool(
      'changeset-management',
      'new',
      `@e2e/${member} --bump minor --summary "${slug}" --slug ${slug}-${member}`,
    )
    expect(created.code).toBe(0)
  }
}

const owedReleaseWithLateIntent = async (world: World): Promise<void> => {
  await freshCheckout(world)
  await addIntents(world, 'first')
  expect((await bump(world)).code).toBe(0)
  await commitAndPush(world, 'chore(release): version packages')
  await addIntents(world, 'late')
  await commitAndPush(world, 'chore: a changeset lands before the release is out')
}

const refusedUploadPhases = async (session: Session): Promise<void> => {
  await session.phase('a published fixture', setupPublishedFixture)

  await session.phase('one refused upload tags nothing and leaves the release PR alone', async (world) => {
    await owedReleaseWithLateIntent(world)
    await world.must(`touch ${BETA_REFUSED}`)

    const run = await world.releaseRun(NPM_PUBLISH)
    expect(run.results).toEqual({ plan: 'success', publish: 'failure', release: 'skipped', reconcile: 'skipped' })
    expect(run.jobs['plan']?.outputs['phase']).toBe('release')
    expect(await npmStatus(world, '@e2e/alpha', '1.1.0')).toBe('200')
    expect(await npmStatus(world, '@e2e/beta', '1.1.0')).toBe('404')
    expect(await remoteTags(world)).not.toContain('@v1.1.0')
  })
}

const partlyUploadedPhases = async (session: Session): Promise<void> => {
  await session.phase('a published fixture', setupPublishedFixture)

  await session.phase('the next run publishes and tags before it plans the next version', async (world) => {
    await owedReleaseWithLateIntent(world)
    await world.must('pnpm --filter @e2e/alpha publish --access public --no-git-checks', { cwd: FIXTURE })
    await freshCheckout(world)

    const run = await world.releaseRun(NPM_PUBLISH)
    expect(run.results).toEqual({ plan: 'success', publish: 'success', release: 'success', reconcile: 'success' })
    expect(await npmStatus(world, '@e2e/beta', '1.1.0')).toBe('200')
    const tags = await remoteTags(world)
    expect(tags).toContain('refs/tags/@e2e/alpha@v1.1.0')
    expect(tags).toContain('refs/tags/@e2e/beta@v1.1.0')
    expect(tags).not.toContain('@v1.2.0')
    await world.must('git fetch -q origin', { cwd: FIXTURE })
    const proposed = await world.must(`git show ${RELEASE_BRANCH}:packages/alpha/package.json`, { cwd: FIXTURE })
    expect(proposed.stdout).toContain('"version": "1.2.0"')
  })
}

const nothingOwedPhases = async (session: Session): Promise<void> => {
  await session.phase('fixture and a registry account', setupPublishingFixture)

  await session.phase('a run with nothing owed uploads the tagged versions npm lacks', async (world) => {
    await freshCheckout(world)
    await world.write(
      `${FIXTURE}/packages/unstarted/package.json`,
      '{ "name": "@e2e/unstarted", "version": "0.0.0" }\n',
    )
    await commitAndPush(world, 'chore: an unstarted package')
    const run = await world.releaseRun(NPM_PUBLISH)
    expect(run.results).toEqual({ plan: 'success', publish: 'success', release: 'skipped', reconcile: 'success' })
    expect(await npmStatus(world, '@e2e/alpha', '1.0.0')).toBe('200')
    expect(await npmStatus(world, '@e2e/beta', '1.0.0')).toBe('200')
    expect(await npmStatus(world, '@e2e/unstarted', '0.0.0')).toBe('404')
  })
}

const mergedReleasePull = async (world: World): Promise<void> => {
  await setupPublishedFixture(world)
  await addIntents(world, 'first')
  await commitAndPush(world, 'chore: changesets')

  const run = await world.releaseRun({ 'ci-workflow': '' })
  expect(run.results).toEqual({ plan: 'success', publish: 'skipped', release: 'skipped', reconcile: 'success' })
  await freshCheckout(world)
  await world.must(`git merge -q --no-edit ${RELEASE_BRANCH} && git push -q origin HEAD:main`, { cwd: FIXTURE })
}

const owedHeadPhases = async (session: Session): Promise<void> => {
  await session.phase('a changeset opens the release PR, and it is merged', mergedReleasePull)

  await session.phase('a head that owes a release is left to its own run', async (world) => {
    const reconciled = await world.job('reconcile', { inputs: { 'ci-workflow': '' } })
    expect(reconciled.steps.map((step) => step.code)).toEqual(reconciled.steps.map(() => 0))
    expect(reconciled.steps.find((step) => step.step === 'head')?.outputs['phase']).toBe('release')
    expect(reconciled.steps.map((step) => step.step)).not.toContain('pr')
  })
}

const tagOnlyPhases = async (session: Session): Promise<void> => {
  await session.phase('a changeset opens the release PR, and it is merged', mergedReleasePull)

  await session.phase('a repository that does not publish to npm tags without uploading', async (world) => {
    await freshCheckout(world)

    const run = await world.releaseRun({ 'ci-workflow': '' })
    expect(run.results).toEqual({ plan: 'success', publish: 'skipped', release: 'success', reconcile: 'success' })
    expect(await remoteTags(world)).toContain('refs/tags/@e2e/alpha@v1.1.0')
    expect(
      (await world.github(
        `/repos/admin/fixture/releases/tags/${encodeURIComponent('@e2e/alpha@v1.1.0')}`,
        S.decodeUnknownSync(Release),
      )).status,
    ).toBe(200)
    expect(await npmStatus(world, '@e2e/alpha', '1.1.0')).toBe('404')
  })
}

Feature('Releasing to npm through the workflow').body(({ scenario }) => {
  scenario(
    'one refused upload tags nothing',
    Gherkin.Do.pipe(
      Given('a container world holding a workspace that publishes to npm')(
        'session',
        () =>
          Effect.promise(() =>
            Session.open({
              repoRoot,
              artifacts: artifactsFor('publishing-refused'),
              filter: process.env['E2E_FILTER'],
              keep: process.env['E2E_KEEP'] === '1',
            })
          ),
      ),
      When('the release workflow runs on the owed release')((s) =>
        Effect.promise(async () => {
          try {
            await refusedUploadPhases(s.session)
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
    'a partly uploaded release is finished before the next version',
    Gherkin.Do.pipe(
      Given('a container world holding a workspace that publishes to npm')(
        'session',
        () =>
          Effect.promise(() =>
            Session.open({
              repoRoot,
              artifacts: artifactsFor('publishing'),
              filter: process.env['E2E_FILTER'],
              keep: process.env['E2E_KEEP'] === '1',
            })
          ),
      ),
      When('the release workflow runs on the next push')((s) =>
        Effect.promise(async () => {
          try {
            await partlyUploadedPhases(s.session)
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
    'a run with nothing owed uploads only what npm lacks',
    Gherkin.Do.pipe(
      Given('a container world whose tagged versions npm has never seen')(
        'session',
        () =>
          Effect.promise(() =>
            Session.open({
              repoRoot,
              artifacts: artifactsFor('publishing-idle'),
              filter: process.env['E2E_FILTER'],
              keep: process.env['E2E_KEEP'] === '1',
            })
          ),
      ),
      When('the release workflow runs on each push')((s) =>
        Effect.promise(async () => {
          try {
            await nothingOwedPhases(s.session)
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
    'an owed head is left to its own run',
    Gherkin.Do.pipe(
      Given('a container world holding a released workspace')(
        'session',
        () =>
          Effect.promise(() =>
            Session.open({
              repoRoot,
              artifacts: artifactsFor('publishing-head'),
              filter: process.env['E2E_FILTER'],
              keep: process.env['E2E_KEEP'] === '1',
            })
          ),
      ),
      When('reconciliation runs on the merged release')((s) =>
        Effect.promise(async () => {
          try {
            await owedHeadPhases(s.session)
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
    'a repository that does not publish only tags',
    Gherkin.Do.pipe(
      Given('a container world holding a released workspace')(
        'session',
        () =>
          Effect.promise(() =>
            Session.open({
              repoRoot,
              artifacts: artifactsFor('publishing-tags'),
              filter: process.env['E2E_FILTER'],
              keep: process.env['E2E_KEEP'] === '1',
            })
          ),
      ),
      When('the release workflow runs on the merged release')((s) =>
        Effect.promise(async () => {
          try {
            await tagOnlyPhases(s.session)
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
