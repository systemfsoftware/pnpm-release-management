import { Gherkin, Given, it, layer, makeFeature, Then, When } from '@systemfsoftware/effect-gherkin-spec'
import { Effect } from 'effect'
import { expect } from 'vitest'
import { setupPublishingFixture } from '../fixture.js'
import { BINS_DIR, FIXTURE, GITHUB_API_URL, GITHUB_TOKEN, REGISTRY, type World } from '../harness.js'
import { Session } from '../session.js'

const Feature = makeFeature({ it, layer })

const repoRoot = decodeURIComponent(new URL('../..', import.meta.url).pathname)

const sh = async (world: World, command: string): Promise<string> =>
  (await world.must(command, { cwd: FIXTURE })).stdout

const statusOf = async (world: World, url: string): Promise<string> =>
  (await sh(world, `curl -s -o /dev/null -w '%{http_code}' -H 'authorization: Bearer ${GITHUB_TOKEN}' '${url}'`)).trim()

const list = (name: string): string =>
  `jq '.privatePackages = ["${name}"]' release.jsonc > release.next && mv release.next release.jsonc`

const privatePhases = async (session: Session): Promise<void> => {
  await session.phase('a released workspace gains two private packages, one of them listed', async (world) => {
    await setupPublishingFixture(world)
    for (const name of ['tool', 'internal']) {
      await world.write(
        `${FIXTURE}/packages/${name}/package.json`,
        `{ "name": "@e2e/${name}", "version": "1.0.0", "private": true }\n`,
      )
    }
    await world.write(`${FIXTURE}/packages/tool/CHANGELOG.md`, '# @e2e/tool\n\n## 1.0.0\n\nThe first release.\n')
    await sh(world, `${list('@e2e/tool')} && git add -A && git commit -q -m "chore: two private packages"`)
    await sh(world, 'git push -q origin HEAD:main')
  })

  await session.phase('a listed name that is not a private package is refused by name', async (world) => {
    await sh(world, list('@e2e/alpha'))
    const refused = await world.exec(`${BINS_DIR}/github-release-management plan`, { cwd: FIXTURE })
    expect(refused.code).not.toBe(0)
    expect(`${refused.stdout}${refused.stderr}`).toContain('private-package-unknown, package: @e2e/alpha')
    await sh(world, 'git checkout -q release.jsonc')
  })

  await session.phase('the release tags the listed package and uploads no private one', async (world) => {
    const run = await world.releaseRun({ 'npm-publish': 'true', 'ci-workflow': '' })

    expect(run.results).toEqual({ plan: 'success', publish: 'success', release: 'success', reconcile: 'success' })
    const tags = await sh(world, 'git ls-remote --tags origin')
    expect(tags).toContain('refs/tags/@e2e/tool@v1.0.0')
    expect(tags).not.toContain('@e2e/internal@')
    const releaseOfTool = `${GITHUB_API_URL}/repos/admin/fixture/releases/tags/%40e2e%2Ftool%40v1.0.0`
    expect(await statusOf(world, releaseOfTool)).toBe('200')
    expect(await statusOf(world, `${REGISTRY}/@e2e%2falpha/1.0.0`)).toBe('200')
    expect(await statusOf(world, `${REGISTRY}/@e2e%2ftool/1.0.0`)).toBe('404')
  })

  await session.phase('a change to the listed package without an intent is refused', async (world) => {
    await sh(world, 'git checkout -q -B topic && printf "x\\n" > packages/tool/main.js && git add -A')
    await sh(world, 'git commit -q -m "feat: tool"')
    const gate = await world.exec(`${BINS_DIR}/changeset-management check main`, { cwd: FIXTURE })
    expect(gate.code).not.toBe(0)
    expect(`${gate.stdout}${gate.stderr}`).toContain('no intent names: @e2e/tool')
  })
}

Feature('Releasing packages that never go to npm').body(({ scenario }) => {
  scenario(
    'a listed private package is released and never uploaded',
    Gherkin.Do.pipe(
      Given('a container world')('session', () =>
        Effect.promise(() =>
          Session.open({
            repoRoot,
            artifacts: `${repoRoot}e2e/.artifacts/${new Date().toISOString().replace(/[:.]/g, '-')}-private`,
            filter: process.env['E2E_FILTER'],
            keep: process.env['E2E_KEEP'] === '1',
          })
        )),
      When('the release workflow runs')((s) =>
        Effect.promise(async () => {
          try {
            await privatePhases(s.session)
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
